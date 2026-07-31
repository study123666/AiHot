import { AiHotError, fetchAiHotItems, type AiHotItemsResult } from "./lib/aihot.ts";
import {
  createSupabaseDigestStore,
  DatabaseError,
  type CompleteRunInput,
  type DigestRunKind,
  type DigestSettings,
  type StartRunInput,
} from "./lib/db.ts";
import { renderDigest } from "./lib/render.ts";
import { selectDigestItems } from "./lib/select.ts";
import type { DigestItem } from "./lib/types.ts";
import { sendWxPusher, WxPusherError } from "./lib/wxpusher.ts";

type DigestMode = DigestRunKind;

export type DigestDependencies = {
  cronSecret: string;
  now: () => Date;
  createRequestId: () => string;
  getSettings: () => Promise<DigestSettings>;
  getSourceEtag: () => Promise<string | null>;
  fetchItems: (etag: string | null) => Promise<AiHotItemsResult>;
  findSentRun: (runKind: DigestRunKind, scheduledFor: string, contentHash: string) => Promise<boolean>;
  startRun: (input: StartRunInput) => Promise<{ id: number; claimed: boolean }>;
  completeRun: (input: CompleteRunInput) => Promise<void>;
  setSourceEtag: (etag: string) => Promise<void>;
  sendMessage: (content: string, summary: string) => Promise<string>;
};

const response = (status: number, body: Record<string, unknown>): Response =>
  Response.json(body, { status });

const secretsMatch = (actual: string | null, expected: string): boolean => {
  const actualBytes = new TextEncoder().encode(actual ?? "");
  const expectedBytes = new TextEncoder().encode(expected);
  const longest = Math.max(actualBytes.length, expectedBytes.length);
  let difference = actualBytes.length ^ expectedBytes.length;

  for (let index = 0; index < longest; index += 1) {
    difference |= (actualBytes[index] ?? 0) ^ (expectedBytes[index] ?? 0);
  }

  return difference === 0;
};

const scheduledWindow = (date: Date, mode: DigestMode): string => {
  if (mode !== "scheduled") return date.toISOString();
  return new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
  )).toISOString();
};

const sha256 = async (content: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const safeErrorCode = (error: unknown): string => {
  if (error instanceof AiHotError || error instanceof WxPusherError || error instanceof DatabaseError) {
    return error.code;
  }
  return "internal_error";
};

const completeFailedRun = async (
  dependencies: DigestDependencies,
  runId: number | null,
  errorCode: string,
  selectedItems: DigestItem[],
  contentHash: string | null,
): Promise<void> => {
  if (runId === null) return;
  try {
    await dependencies.completeRun({
      id: runId,
      status: "failed",
      itemCount: selectedItems.length,
      selectedItems,
      contentHash,
      errorCode,
      errorDetail: errorCode,
    });
  } catch {
    // A started run remains a duplicate guard if recording the failure also fails.
  }
};

const asMode = (value: string | null): DigestMode | null =>
  value === null || value === "scheduled" ? "scheduled" :
  value === "test" || value === "preview" ? value : null;

export const handleDigestRequest = async (
  request: Request,
  dependencies: DigestDependencies,
): Promise<Response> => {
  if (request.method !== "POST") return response(405, { status: "method_not_allowed" });
  if (!secretsMatch(request.headers.get("x-cron-secret"), dependencies.cronSecret)) {
    return response(401, { status: "unauthorized" });
  }

  const mode = asMode(new URL(request.url).searchParams.get("mode"));
  if (!mode) return response(400, { status: "invalid_mode" });

  const requestId = dependencies.createRequestId();
  const scheduledFor = scheduledWindow(dependencies.now(), mode);
  let runId: number | null = null;
  let selectedItems: DigestItem[] = [];
  let contentHash: string | null = null;

  try {
    const settings = await dependencies.getSettings();
    const started = await dependencies.startRun({ requestId, runKind: mode, scheduledFor });
    if (!started.claimed) return response(200, { status: "skipped", requestId });
    runId = started.id;

    if (!settings.enabled) {
      await dependencies.completeRun({ id: runId, status: "skipped", errorCode: "digest_disabled" });
      return response(200, { status: "skipped", requestId });
    }

    const source = await dependencies.fetchItems(await dependencies.getSourceEtag());
    if (source.kind === "not_modified") {
      await dependencies.completeRun({ id: runId, status: "skipped", errorCode: "source_not_modified" });
      return response(200, { status: "skipped", requestId });
    }

    selectedItems = selectDigestItems(source.items, settings.itemLimit);
    if (selectedItems.length === 0) {
      await dependencies.completeRun({
        id: runId,
        status: "failed",
        selectedItems,
        errorCode: "source_empty",
        errorDetail: "source_empty",
      });
      return response(502, { status: "failed", requestId });
    }

    const content = renderDigest(selectedItems, dependencies.now());
    contentHash = await sha256(content);
    if (mode === "scheduled" && await dependencies.findSentRun(mode, scheduledFor, contentHash)) {
      await dependencies.completeRun({
        id: runId,
        status: "skipped",
        contentHash,
        itemCount: selectedItems.length,
        selectedItems,
        errorCode: "already_sent",
      });
      if (source.etag) {
        try {
          await dependencies.setSourceEtag(source.etag);
        } catch {
          // The sent-run record still prevents a duplicate if this cache update is unavailable.
        }
      }
      return response(200, { status: "skipped", requestId });
    }

    if (mode === "preview") {
      await dependencies.completeRun({
        id: runId,
        status: "preview",
        contentHash,
        itemCount: selectedItems.length,
        selectedItems,
      });
      return response(200, { status: "preview", requestId, content });
    }

    const summary = mode === "test" ? "【测试】AI HOT 精选简报" : "AI HOT 精选简报";
    const providerMessageId = await dependencies.sendMessage(content, summary);
    await dependencies.completeRun({
      id: runId,
      status: "sent",
      contentHash,
      itemCount: selectedItems.length,
      selectedItems,
      providerMessageId,
    });

    if (mode === "scheduled" && source.etag) {
      try {
        await dependencies.setSourceEtag(source.etag);
      } catch {
        // Delivery has succeeded; later content-hash de-duplication makes a retry safe.
      }
    }

    return response(200, { status: "sent", requestId });
  } catch (error) {
    const errorCode = safeErrorCode(error);
    await completeFailedRun(dependencies, runId, errorCode, selectedItems, contentHash);
    return response(500, { status: "failed", requestId, errorCode });
  }
};

const requiredEnvironment = (name: string): string => {
  const value = Deno.env.get(name);
  if (!value) throw new DatabaseError("configuration_missing");
  return value;
};

const createRuntimeDependencies = (): DigestDependencies => {
  const store = createSupabaseDigestStore(
    requiredEnvironment("SUPABASE_URL"),
    requiredEnvironment("SUPABASE_SERVICE_ROLE_KEY"),
  );
  const spt = requiredEnvironment("WXPUSHER_SPT");

  return {
    cronSecret: requiredEnvironment("DIGEST_CRON_SECRET"),
    now: () => new Date(),
    createRequestId: () => crypto.randomUUID(),
    getSettings: store.getSettings,
    getSourceEtag: store.getSourceEtag,
    fetchItems: (etag) => fetchAiHotItems(fetch, etag),
    findSentRun: store.findSentRun,
    startRun: store.startRun,
    completeRun: store.completeRun,
    setSourceEtag: store.setSourceEtag,
    sendMessage: (content, summary) => sendWxPusher(fetch, spt, content, summary),
  };
};

if (import.meta.main) {
  Deno.serve((request) => {
    try {
      return handleDigestRequest(request, createRuntimeDependencies());
    } catch {
      return response(500, { status: "failed", errorCode: "configuration_missing" });
    }
  });
}

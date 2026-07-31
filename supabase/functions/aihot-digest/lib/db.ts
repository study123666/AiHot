import type { DigestItem } from "./types.ts";

export type DigestRunKind = "scheduled" | "test" | "preview";
export type DigestRunStatus = "started" | "skipped" | "sent" | "failed" | "preview";

export type DigestSettings = {
  enabled: boolean;
  itemLimit: number;
};

export type StartRunInput = {
  requestId: string;
  runKind: DigestRunKind;
  scheduledFor: string;
};

export type CompleteRunInput = {
  id: number;
  status: Exclude<DigestRunStatus, "started">;
  contentHash?: string | null;
  itemCount?: number;
  selectedItems?: DigestItem[];
  providerMessageId?: string | null;
  errorCode?: string | null;
  errorDetail?: string | null;
};

export type DigestStore = {
  getSettings: () => Promise<DigestSettings>;
  getSourceEtag: () => Promise<string | null>;
  setSourceEtag: (etag: string) => Promise<void>;
  findSentRun: (runKind: DigestRunKind, scheduledFor: string, contentHash: string) => Promise<boolean>;
  startRun: (input: StartRunInput) => Promise<{ id: number; claimed: boolean }>;
  completeRun: (input: CompleteRunInput) => Promise<void>;
};

export class DatabaseError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "DatabaseError";
  }
}

type FetchImpl = (input: Request | URL | string, init?: RequestInit) => Promise<Response>;

const sourceKey = "aihot-selected";

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const safeItemLimit = (value: unknown): number => {
  const number = asNumber(value);
  return number && number >= 1 && number <= 20 ? number : 5;
};

export const createSupabaseDigestStore = (
  supabaseUrl: string,
  serviceRoleKey: string,
  fetchImpl: FetchImpl = fetch,
): DigestStore => {
  const baseUrl = supabaseUrl.replace(/\/$/, "");

  const request = async (
    path: string,
    init: RequestInit = {},
  ): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/rest/v1/${path}`, {
        ...init,
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
          ...init.headers,
        },
      });
    } catch {
      throw new DatabaseError("database_network_error");
    }

    if (!response.ok) throw new DatabaseError(`database_http_${response.status}`);
    if (response.status === 204) return null;

    try {
      return await response.json();
    } catch {
      throw new DatabaseError("database_invalid_response");
    }
  };

  return {
    async getSettings(): Promise<DigestSettings> {
      const rows = await request("digest_settings?singleton=eq.true&select=enabled,item_limit");
      if (!Array.isArray(rows) || rows.length === 0) return { enabled: true, itemLimit: 5 };
      const settings = asRecord(rows[0]);
      return { enabled: settings.enabled === true, itemLimit: safeItemLimit(settings.item_limit) };
    },

    async getSourceEtag(): Promise<string | null> {
      const rows = await request(
        `digest_source_state?source_key=eq.${sourceKey}&select=etag&limit=1`,
      );
      if (!Array.isArray(rows) || rows.length === 0) return null;
      const etag = asRecord(rows[0]).etag;
      return typeof etag === "string" && etag ? etag : null;
    },

    async setSourceEtag(etag: string): Promise<void> {
      await request("digest_source_state?on_conflict=source_key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ source_key: sourceKey, etag, fetched_at: new Date().toISOString() }),
      });
    },

    async findSentRun(
      runKind: DigestRunKind,
      scheduledFor: string,
      contentHash: string,
    ): Promise<boolean> {
      const query = new URLSearchParams({
        run_kind: `eq.${runKind}`,
        scheduled_for: `eq.${scheduledFor}`,
        content_hash: `eq.${contentHash}`,
        status: "eq.sent",
        select: "id",
        limit: "1",
      });
      const rows = await request(`digest_runs?${query}`);
      return Array.isArray(rows) && rows.length > 0;
    },

    async startRun(input: StartRunInput): Promise<{ id: number; claimed: boolean }> {
      try {
        const rows = await request("digest_runs", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            request_id: input.requestId,
            run_kind: input.runKind,
            scheduled_for: input.scheduledFor,
            status: "started",
          }),
        });
        const id = Array.isArray(rows) ? asNumber(asRecord(rows[0]).id) : null;
        if (id === null) throw new DatabaseError("database_invalid_response");
        return { id, claimed: true };
      } catch (error) {
        if (error instanceof DatabaseError && error.code === "database_http_409") {
          return { id: 0, claimed: false };
        }
        throw error;
      }
    },

    async completeRun(input: CompleteRunInput): Promise<void> {
      await request(`digest_runs?id=eq.${input.id}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: input.status,
          content_hash: input.contentHash ?? null,
          item_count: input.itemCount ?? 0,
          selected_items: input.selectedItems ?? [],
          provider_message_id: input.providerMessageId ?? null,
          error_code: input.errorCode ?? null,
          error_detail: input.errorDetail ?? null,
          completed_at: new Date().toISOString(),
        }),
      });
    },
  };
};

import type { DigestItem } from "./types.ts";

export type FetchImpl = (
  input: Request | URL | string,
  init?: RequestInit,
) => Promise<Response>;

export type SleepImpl = (milliseconds: number) => Promise<void>;

export type AiHotItemsResult =
  | { kind: "items"; etag: string | null; items: DigestItem[] }
  | { kind: "not_modified"; etag: string | null };

export class AiHotError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "AiHotError";
  }
}

const endpoint = "https://aihot.virxact.com/api/v1/items?mode=selected&window=24h&limit=20";
const retryableStatuses = new Set([429, 503]);
const maxRetries = 2;
const defaultRetryDelayMs = 1_000;
const maxRetryDelayMs = 15_000;

const sleep: SleepImpl = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const retryDelayMs = (response: Response, attempt: number): number => {
  const retryAfter = response.headers.get("retry-after")?.trim();
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) {
      return Math.min(Math.max(0, seconds * 1_000), maxRetryDelayMs);
    }

    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) {
      return Math.min(Math.max(0, retryAt - Date.now()), maxRetryDelayMs);
    }
  }

  return Math.min(defaultRetryDelayMs * (2 ** attempt), maxRetryDelayMs);
};

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

const asString = (value: unknown): string => typeof value === "string" ? value : "";

const asNumber = (value: unknown): number => {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
};

const asBoolean = (value: unknown): boolean => value === true;

const normalizeItem = (value: unknown): DigestItem => {
  const record = asRecord(value);
  const source = asRecord(record.source);
  const links = asRecord(record.links);
  const attribution = asRecord(record.attribution);
  const id = asString(record.id).trim();
  const category = asString(record.category).trim();
  const tags = Array.isArray(record.tags)
    ? record.tags.filter((tag): tag is string => typeof tag === "string" && Boolean(tag.trim()))
    : category ? [category] : [];

  return {
    id,
    title: asString(record.title),
    summary: asString(record.summary),
    sourceName: asString(source.name).trim() || asString(attribution.name).trim() || "AI HOT",
    canonicalUrl: asString(links.aihot).trim() || asString(attribution.url).trim() ||
      (id ? `https://aihot.virxact.com/items/${encodeURIComponent(id)}` : ""),
    originalUrl: asString(links.original).trim() || null,
    publishedAt: asString(record.publishedAt).trim() || asString(record.discoveredAt).trim(),
    editorScore: asNumber(record.score),
    editorSelected: asBoolean(record.selected),
    tags,
  };
};

export const fetchAiHotItems = async (
  fetchImpl: FetchImpl,
  etag?: string | null,
  sleepImpl: SleepImpl = sleep,
): Promise<AiHotItemsResult> => {
  const headers = new Headers({ Accept: "application/json" });
  if (etag) headers.set("If-None-Match", etag);

  let response: Response | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      response = await fetchImpl(endpoint, { method: "GET", headers });
    } catch {
      throw new AiHotError("source_network_error");
    }

    if (!retryableStatuses.has(response.status) || attempt === maxRetries) break;
    await sleepImpl(retryDelayMs(response, attempt));
  }

  if (response === null) throw new AiHotError("source_network_error");

  const responseEtag = response.headers.get("etag") ?? etag ?? null;
  if (response.status === 304) return { kind: "not_modified", etag: responseEtag };
  if (!response.ok) throw new AiHotError(`source_http_${response.status}`);

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AiHotError("source_invalid_json");
  }

  const records = asRecord(payload).items;
  if (!Array.isArray(records)) throw new AiHotError("source_invalid_payload");

  return {
    kind: "items",
    etag: responseEtag,
    items: records.map(normalizeItem),
  };
};

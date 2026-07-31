import type { FetchImpl } from "./aihot.ts";

export class WxPusherError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "WxPusherError";
  }
}

const endpoint = "https://wxpusher.zjiecode.com/api/send/message/simple-push";

const asMessageId = (value: unknown): string => {
  if (typeof value === "string" && value) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
};

export const sendWxPusher = async (
  fetchImpl: FetchImpl,
  spt: string,
  content: string,
  summary: string,
): Promise<string> => {
  if (!spt.trim()) throw new WxPusherError("provider_not_configured");

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spt, content, summary, contentType: 3 }),
    });
  } catch {
    throw new WxPusherError("provider_network_error");
  }

  if (!response.ok) throw new WxPusherError(`provider_http_${response.status}`);

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new WxPusherError("provider_invalid_response");
  }

  const record = typeof payload === "object" && payload !== null
    ? payload as Record<string, unknown>
    : {};
  if (record.code !== 1000) throw new WxPusherError("provider_rejected");

  const data = typeof record.data === "object" && record.data !== null
    ? record.data as Record<string, unknown>
    : {};
  const messageId = asMessageId(data.messageId) || asMessageId(data.id);
  if (!messageId) throw new WxPusherError("provider_invalid_response");

  return messageId;
};

import { handleDigestRequest } from "../index.ts";
import type { DigestItem } from "../lib/types.ts";

const assertEquals = (actual: unknown, expected: unknown): void => {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`Expected ${expectedJson}, received ${actualJson}`);
  }
};

const item: DigestItem = {
  id: "one",
  title: "Model release",
  summary: "Summary",
  sourceName: "Official RSS",
  canonicalUrl: "https://aihot.virxact.com/items/one",
  originalUrl: "https://example.com/one",
  publishedAt: "2026-07-31T00:00:00.000Z",
  editorScore: 80,
  editorSelected: true,
  tags: [],
};

const createDependencies = (overrides: Record<string, unknown> = {}) => {
  const completed: Array<Record<string, unknown>> = [];
  const sent: Array<{ content: string; summary: string }> = [];
  const base = {
    cronSecret: "secret",
    now: () => new Date("2026-07-31T00:20:00.000Z"),
    createRequestId: () => "00000000-0000-4000-8000-000000000001",
    getSettings: async () => ({ enabled: true, itemLimit: 5 }),
    getSourceEtag: async () => null,
    fetchItems: async () => ({ kind: "items" as const, etag: "etag-2", items: [item] }),
    findSentRun: async () => false,
    startRun: async () => ({ id: 1, claimed: true }),
    completeRun: async (run: Record<string, unknown>) => completed.push(run),
    setSourceEtag: async () => undefined,
    sendMessage: async (content: string, summary: string) => {
      sent.push({ content, summary });
      return "message-1";
    },
  };

  return { ...base, ...overrides, completed, sent };
};

Deno.test("handler rejects a missing cron secret without fetching", async () => {
  let fetched = false;
  const dependencies = createDependencies({
    fetchItems: async () => {
      fetched = true;
      throw new Error("unreachable");
    },
  });

  const response = await handleDigestRequest(
    new Request("https://example.test", { method: "POST" }),
    dependencies as never,
  );

  assertEquals(response.status, 401);
  assertEquals(fetched, false);
});

Deno.test("preview writes an audit run but never sends through WxPusher", async () => {
  const dependencies = createDependencies();
  const response = await handleDigestRequest(
    new Request("https://example.test?mode=preview", {
      method: "POST",
      headers: { "x-cron-secret": "secret" },
    }),
    dependencies as never,
  );

  const body = await response.json();
  assertEquals(response.status, 200);
  assertEquals(body.status, "preview");
  assertEquals(dependencies.sent.length, 0);
  assertEquals(dependencies.completed[0].status, "preview");
});

Deno.test("scheduled requests skip content that was already sent", async () => {
  const dependencies = createDependencies({ findSentRun: async () => true });
  const response = await handleDigestRequest(
    new Request("https://example.test?mode=scheduled", {
      method: "POST",
      headers: { "x-cron-secret": "secret" },
    }),
    dependencies as never,
  );

  const body = await response.json();
  assertEquals(response.status, 200);
  assertEquals(body.status, "skipped");
  assertEquals(dependencies.sent.length, 0);
  assertEquals(dependencies.completed[0].status, "skipped");
});

Deno.test("test requests send a clearly marked message", async () => {
  const dependencies = createDependencies();
  const response = await handleDigestRequest(
    new Request("https://example.test?mode=test", {
      method: "POST",
      headers: { "x-cron-secret": "secret" },
    }),
    dependencies as never,
  );

  const body = await response.json();
  assertEquals(response.status, 200);
  assertEquals(body.status, "sent");
  assertEquals(dependencies.sent[0].summary, "【测试】AI HOT 精选简报");
  assertEquals(dependencies.completed[0].status, "sent");
});

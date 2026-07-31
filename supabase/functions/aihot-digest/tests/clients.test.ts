import { fetchAiHotItems } from "../lib/aihot.ts";
import { sendWxPusher } from "../lib/wxpusher.ts";

const assertEquals = (actual: unknown, expected: unknown): void => {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`Expected ${expectedJson}, received ${actualJson}`);
  }
};

const assertIncludes = (text: string, expected: string): void => {
  if (!text.includes(expected)) throw new Error(`Expected ${text} to include ${expected}`);
};

const assertRejects = async (
  operation: () => Promise<unknown>,
  expectedMessage: string,
  excludedMessage: string,
): Promise<void> => {
  try {
    await operation();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    assertIncludes(message, expectedMessage);
    if (message.includes(excludedMessage)) {
      throw new Error("Sensitive value was included in an error");
    }
    return;
  }
  throw new Error("Expected operation to reject");
};

Deno.test("fetchAiHotItems sends the selected-items query and normalizes items", async () => {
  let requestUrl = "";
  let requestHeaders: HeadersInit | undefined;
  const result = await fetchAiHotItems(async (input, init) => {
    requestUrl = String(input);
    requestHeaders = init?.headers;
    return Response.json({
      schemaVersion: 1,
      items: [{
        id: "item-1",
        title: "Model release",
        summary: "Summary",
        source: { name: "Official RSS" },
        links: {
          aihot: "https://aihot.virxact.com/items/item-1",
          original: "https://example.com/item-1",
        },
        publishedAt: "2026-07-31T00:00:00.000Z",
        score: 91,
        selected: true,
        category: "models",
      }],
    }, { headers: { etag: "etag-2" } });
  }, "etag-1");

  assertEquals(requestUrl, "https://aihot.virxact.com/api/v1/items?mode=selected&window=24h&limit=20");
  assertEquals(new Headers(requestHeaders).get("if-none-match"), "etag-1");
  assertEquals(result.kind, "items");
  if (result.kind === "items") {
    assertEquals(result.etag, "etag-2");
    assertEquals(result.items[0].sourceName, "Official RSS");
    assertEquals(result.items[0].editorScore, 91);
    assertEquals(result.items[0].tags, ["models"]);
  }
});

Deno.test("fetchAiHotItems returns not_modified for 304", async () => {
  const result = await fetchAiHotItems(
    async () => new Response(null, { status: 304, headers: { etag: "etag-2" } }),
    "etag-1",
  );

  assertEquals(result, { kind: "not_modified", etag: "etag-2" });
});

Deno.test("fetchAiHotItems retries 429 using Retry-After", async () => {
  let attempts = 0;
  const delays: number[] = [];
  const result = await fetchAiHotItems(
    async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(null, { status: 429, headers: { "retry-after": "3" } });
      }
      return Response.json({ schemaVersion: 1, items: [] });
    },
    null,
    async (milliseconds) => delays.push(milliseconds),
  );

  assertEquals(attempts, 2);
  assertEquals(delays, [3_000]);
  assertEquals(result, { kind: "items", etag: null, items: [] });
});

Deno.test("fetchAiHotItems retries 503 twice and then returns the source error", async () => {
  let attempts = 0;
  const delays: number[] = [];

  await assertRejects(
    () => fetchAiHotItems(
      async () => {
        attempts += 1;
        return new Response(null, { status: 503 });
      },
      null,
      async (milliseconds) => delays.push(milliseconds),
    ),
    "source_http_503",
    "upstream-secret",
  );

  assertEquals(attempts, 3);
  assertEquals(delays, [1_000, 2_000]);
});

Deno.test("source errors do not include the upstream response body", async () => {
  await assertRejects(
    () => fetchAiHotItems(
      async () => new Response("secret upstream detail", { status: 503 }),
      null,
      async () => {},
    ),
    "source_http_503",
    "secret upstream detail",
  );
});

Deno.test("sendWxPusher returns the provider message ID on success", async () => {
  const result = await sendWxPusher(
    async (_input, init) => {
      assertEquals(new Headers(init?.headers).get("content-type"), "application/json");
      const body = JSON.parse(String(init?.body));
      assertEquals(body, {
        spt: "SPT-secret",
        content: "body",
        summary: "summary",
        contentType: 3,
      });
      return Response.json({ code: 1000, msg: "ok", data: { messageId: "message-1" } });
    },
    "SPT-secret",
    "body",
    "summary",
  );

  assertEquals(result, "message-1");
});

Deno.test("sendWxPusher accepts a numeric provider message ID", async () => {
  const result = await sendWxPusher(
    async () => Response.json({ code: 1000, msg: "ok", data: { messageId: 12345 } }),
    "SPT-secret",
    "body",
    "summary",
  );

  assertEquals(result, "12345");
});

Deno.test("sendWxPusher treats a successful response without an ID as sent", async () => {
  const result = await sendWxPusher(
    async () => Response.json({ code: "1000", msg: "ok" }),
    "SPT-secret",
    "body",
    "summary",
  );

  assertEquals(result, "");
});

Deno.test("sendWxPusher excludes SPT from rejected errors", async () => {
  await assertRejects(
    () => sendWxPusher(
      async () => Response.json({ code: 9999, msg: "SPT-secret rejected" }),
      "SPT-secret",
      "body",
      "summary",
    ),
    "provider_rejected",
    "SPT-secret",
  );
});

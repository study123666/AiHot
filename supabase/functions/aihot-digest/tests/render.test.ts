import { renderDigest } from "../lib/render.ts";
import type { DigestItem } from "../lib/types.ts";

const assertIncludes = (text: string, expected: string): void => {
  if (!text.includes(expected)) {
    throw new Error(`Expected text to include ${expected}`);
  }
};

const item: DigestItem = {
  id: "one",
  title: "Model release",
  summary: "A concise Chinese summary.",
  sourceName: "Official RSS",
  canonicalUrl: "https://aihot.virxact.com/items/one",
  originalUrl: "https://example.com/one",
  publishedAt: "2026-07-31T00:00:00.000Z",
  editorScore: 80,
  editorSelected: true,
  tags: ["models"],
};

Deno.test("renderDigest preserves attribution and both links", () => {
  const message = renderDigest([item], new Date("2026-07-31T00:20:00.000Z"));

  assertIncludes(message, "AI HOT");
  assertIncludes(message, "1. Model release");
  assertIncludes(message, "A concise Chinese summary.");
  assertIncludes(message, "Official RSS");
  assertIncludes(message, "https://aihot.virxact.com/items/one");
  assertIncludes(message, "https://example.com/one");
});

Deno.test("renderDigest accurately reports fewer than five items", () => {
  const message = renderDigest([item], new Date("2026-07-31T00:20:00.000Z"));

  assertIncludes(message, "1 条");
});

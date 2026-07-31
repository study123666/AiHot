import { selectDigestItems } from "../lib/select.ts";
import type { DigestItem } from "../lib/types.ts";

const assertEquals = (actual: unknown, expected: unknown): void => {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`Expected ${expectedJson}, received ${actualJson}`);
  }
};

const item = (
  id: string,
  editorScore: number,
  editorSelected = false,
): DigestItem => ({
  id,
  title: `Title ${id}`,
  summary: `Summary ${id}`,
  sourceName: "AI HOT",
  canonicalUrl: `https://aihot.virxact.com/items/${id}`,
  originalUrl: null,
  publishedAt: "2026-07-31T00:00:00.000Z",
  editorScore,
  editorSelected,
  tags: [],
});

Deno.test("editor picks sort first, then score, and only five remain", () => {
  const output = selectDigestItems([
    item("low", 99),
    item("picked", 10, true),
    item("high", 90),
    item("two", 80),
    item("three", 70),
    item("four", 60),
  ], 5);

  assertEquals(output.map((entry) => entry.id), [
    "picked",
    "low",
    "high",
    "two",
    "three",
  ]);
});

Deno.test("invalid items are excluded and duplicate IDs keep the highest score", () => {
  const invalid = item("invalid", 100);
  invalid.title = " ";

  const output = selectDigestItems([
    item("same", 40),
    item("same", 80),
    invalid,
  ], 5);

  assertEquals(output.map((entry) => entry.id), ["same"]);
  assertEquals(output[0].editorScore, 80);
});

import type { DigestItem } from "./types.ts";

const isUsableItem = (item: DigestItem): boolean =>
  Boolean(item.id.trim() && item.title.trim() && item.canonicalUrl.trim());

export const selectDigestItems = (
  items: DigestItem[],
  limit: number,
): DigestItem[] => {
  const uniqueById = new Map<string, DigestItem>();

  for (const item of items) {
    if (!isUsableItem(item)) continue;

    const previous = uniqueById.get(item.id);
    if (!previous || item.editorScore > previous.editorScore) {
      uniqueById.set(item.id, item);
    }
  }

  const safeLimit = Math.max(1, Math.min(limit, 20));
  return [...uniqueById.values()]
    .sort((left, right) =>
      Number(right.editorSelected) - Number(left.editorSelected) ||
      right.editorScore - left.editorScore ||
      right.publishedAt.localeCompare(left.publishedAt) ||
      left.id.localeCompare(right.id)
    )
    .slice(0, safeLimit);
};

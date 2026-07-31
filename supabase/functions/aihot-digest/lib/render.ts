import type { DigestItem } from "./types.ts";

const shanghaiTimestamp = (date: Date): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "00";

  return `${value("year")}-${value("month")}-${value("day")} ${value("hour")}:${value("minute")}`;
};

const renderItem = (item: DigestItem, index: number): string => {
  const links = [
    `AI HOT: ${item.canonicalUrl}`,
    ...(item.originalUrl ? [`原文: ${item.originalUrl}`] : []),
  ];

  return [
    `## ${index + 1}. ${item.title.trim()}`,
    item.summary.trim() || "暂无摘要。",
    `来源: ${item.sourceName.trim() || "AI HOT"}`,
    ...links,
  ].join("\n");
};

export const renderDigest = (items: DigestItem[], generatedAt: Date): string =>
  [
    "# AI HOT 精选简报",
    `${shanghaiTimestamp(generatedAt)} (Asia/Shanghai) · 共 ${items.length} 条`,
    ...items.map(renderItem),
  ].join("\n\n");

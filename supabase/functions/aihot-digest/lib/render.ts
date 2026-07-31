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

const escapeInlineMarkdown = (value: string): string =>
  value.replace(/([\\`*_{}\[\]()#+|>])/g, "\\$1");

const compactText = (value: string, fallback: string): string => {
  const compact = value.replace(/\s+/g, " ").trim();
  return escapeInlineMarkdown(compact || fallback);
};

const renderItem = (item: DigestItem, index: number): string => {
  const title = compactText(item.title, "未命名资讯");
  const summary = compactText(item.summary, "暂无摘要");
  const source = compactText(item.sourceName, "AI HOT");
  const links = item.originalUrl
    ? `[查看 AI HOT](${item.canonicalUrl}) · [阅读原文](${item.originalUrl})`
    : `[查看 AI HOT](${item.canonicalUrl})`;

  return [
    `### ${String(index + 1).padStart(2, "0")}｜${title}`,
    `> ${summary}`,
    `**来源**：${source}`,
    links,
  ].join("\n\n");
};

export const renderDigest = (items: DigestItem[], generatedAt: Date): string => {
  const itemSections = items.flatMap((item, index) => [renderItem(item, index), "---"]);

  return [
    "# AI HOT · 精选简报",
    `> 更新时间：${shanghaiTimestamp(generatedAt)}（北京时间）`,
    `> 本次精选：${items.length} 条`,
    "---",
    ...itemSections,
    "*内容来自 AI HOT 默认精选，仅作信息整理。*",
  ].join("\n\n");
};

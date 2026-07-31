export type DigestItem = {
  id: string;
  title: string;
  summary: string;
  sourceName: string;
  canonicalUrl: string;
  originalUrl: string | null;
  publishedAt: string;
  editorScore: number;
  editorSelected: boolean;
  tags: string[];
};

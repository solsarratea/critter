import { isRecord } from "../../crit/record";

const CHAPTER_PATH = "/story/chapter";

export interface ChapterLink {
  readonly folder: string;
  readonly chapterId: string;
}

export function chapterLink(scheme: string, extensionId: string, link: ChapterLink): string {
  return `${scheme}://${extensionId}${CHAPTER_PATH}?${encodeURIComponent(JSON.stringify(link))}`;
}

export function parseChapterLink(path: string, query: string): ChapterLink | undefined {
  if (path !== CHAPTER_PATH) return undefined;
  for (const text of [query, safeDecode(query)]) {
    try {
      const value: unknown = JSON.parse(text);
      if (!isRecord(value)) continue;
      const { folder, chapterId } = value;
      if (typeof folder === "string" && typeof chapterId === "string") return { folder, chapterId };
    } catch {}
  }
  return undefined;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

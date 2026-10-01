import { createHash } from "node:crypto";
import type { ResolvedHunk, ResolvedStory } from "../ui/storyTreeModel";

export interface WalkStop {
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly chapterCount: number;
  readonly hunkIndex: number;
  readonly hunkCount: number;
  readonly hunk: ResolvedHunk & { readonly newStart: number };
}

export function walkOrder(resolved: ResolvedStory): readonly WalkStop[] {
  const stops: WalkStop[] = [];
  resolved.chapters.forEach((chapter, chapterIndex) => {
    const placed = chapter.hunks.filter((h): h is ResolvedHunk & { newStart: number } => h.newStart !== undefined);
    placed.forEach((hunk, hunkIndex) => {
      stops.push({
        chapterId: chapter.id,
        chapterIndex,
        chapterCount: resolved.chapters.length,
        hunkIndex,
        hunkCount: placed.length,
        hunk,
      });
    });
  });
  return stops;
}

export function step(order: readonly WalkStop[], current: number, direction: 1 | -1): number {
  if (order.length === 0) return -1;
  if (current < 0) return direction === 1 ? 0 : order.length - 1;
  return Math.min(order.length - 1, Math.max(0, current + direction));
}

export function breadcrumb(stop: WalkStop): string {
  return `ch ${stop.chapterIndex + 1}/${stop.chapterCount} · hunk ${stop.hunkIndex + 1}/${stop.hunkCount}`;
}

// content-based so a regenerated story starts with fresh read marks
export function storyFingerprint(resolved: ResolvedStory): string {
  const material = JSON.stringify(resolved.story.chapters.map((c) => [c.id, c.title, c.hunkRefs]));
  return createHash("sha1").update(material).digest("hex").slice(0, 12);
}

export interface MementoLike {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

export class ReadMarks {
  private readonly key: string;
  private ids: Set<string>;

  constructor(
    private readonly memento: MementoLike,
    reviewKey: string,
    fingerprint: string,
  ) {
    this.key = `crit.story.read:${reviewKey}:${fingerprint}`;
    const stored = memento.get<unknown>(this.key);
    this.ids = new Set(Array.isArray(stored) ? stored.filter((v): v is string => typeof v === "string") : []);
  }

  has(chapterId: string): boolean {
    return this.ids.has(chapterId);
  }

  all(): ReadonlySet<string> {
    return this.ids;
  }

  async set(chapterId: string, read: boolean): Promise<void> {
    if (read) this.ids.add(chapterId);
    else this.ids.delete(chapterId);
    await this.memento.update(this.key, [...this.ids]);
  }
}

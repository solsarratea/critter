import { createHash } from "node:crypto";
import { isRecord } from "../../crit/record";
import { isPlaced, type PlacedHunk, type ResolvedStory } from "./resolvedStory";
import { type MementoLike, StoryMemento } from "./storyMemento";

export type WalkDirection = 1 | -1;

export interface WalkStop {
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly chapterCount: number;
  readonly hunkIndex: number;
  readonly hunkCount: number;
  readonly hunk: PlacedHunk;
}

export function walkOrder(resolved: ResolvedStory): readonly WalkStop[] {
  const stops: WalkStop[] = [];
  resolved.chapters.forEach((chapter, chapterIndex) => {
    const placed = chapter.hunks.filter(isPlaced);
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

export function step(order: readonly WalkStop[], current: number, direction: WalkDirection): number {
  if (order.length === 0) return -1;
  if (current < 0) return direction === 1 ? 0 : order.length - 1;
  return Math.min(order.length - 1, Math.max(0, current + direction));
}

export function chapterStep(order: readonly WalkStop[], current: number, direction: WalkDirection): number {
  if (order.length === 0) return -1;
  if (current < 0) return direction === 1 ? 0 : firstOfChapter(order, order.length - 1);
  const chapter = order[current]?.chapterIndex;
  const target = order.findIndex((stop) =>
    direction === 1 ? stop.chapterIndex === (chapter ?? -1) + 1 : stop.chapterIndex === (chapter ?? 0) - 1,
  );
  if (target >= 0) return target;
  return direction === -1 ? firstOfChapter(order, current) : -1;
}

function firstOfChapter(order: readonly WalkStop[], index: number): number {
  const chapter = order[index]?.chapterIndex;
  return order.findIndex((stop) => stop.chapterIndex === chapter);
}

export interface HunkKey {
  readonly chapterId: string;
  readonly filePath: string;
  readonly oldStart: number;
}

export function indexOfHunk(order: readonly WalkStop[], key: HunkKey): number {
  return order.findIndex(
    (stop) =>
      stop.chapterId === key.chapterId && stop.hunk.filePath === key.filePath && stop.hunk.oldStart === key.oldStart,
  );
}

export function breadcrumb(stop: WalkStop): string {
  return `ch ${stop.chapterIndex + 1}/${stop.chapterCount} · hunk ${stop.hunkIndex + 1}/${stop.hunkCount}`;
}

// content-based so a regenerated story starts with fresh read marks
export function storyFingerprint(resolved: ResolvedStory): string {
  const material = JSON.stringify(resolved.story.chapters.map((c) => [c.id, c.title, c.hunkRefs]));
  return createHash("sha1").update(material).digest("hex").slice(0, 12);
}

export class ReadMarks {
  private readonly store: StoryMemento<readonly string[]>;
  private readonly ids: Set<string>;

  constructor(memento: MementoLike, reviewKey: string, fingerprint: string) {
    this.store = new StoryMemento(memento, "read", reviewKey, fingerprint, (stored) =>
      Array.isArray(stored) ? stored.filter((v): v is string => typeof v === "string") : undefined,
    );
    this.ids = new Set(this.store.get());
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
    await this.store.set([...this.ids]);
  }
}

export class WalkPosition {
  private readonly store: StoryMemento<HunkKey>;

  constructor(memento: MementoLike, reviewKey: string, fingerprint: string) {
    this.store = new StoryMemento(memento, "position", reviewKey, fingerprint, parseHunkKey);
  }

  get(): HunkKey | undefined {
    return this.store.get();
  }

  set(stop: WalkStop | undefined): Thenable<void> {
    return this.store.set(
      stop === undefined
        ? undefined
        : { chapterId: stop.chapterId, filePath: stop.hunk.filePath, oldStart: stop.hunk.oldStart },
    );
  }
}

function parseHunkKey(stored: unknown): HunkKey | undefined {
  if (!isRecord(stored)) return undefined;
  const { chapterId, filePath, oldStart } = stored;
  if (typeof chapterId !== "string" || typeof filePath !== "string" || typeof oldStart !== "number") return undefined;
  return { chapterId, filePath, oldStart };
}

import { type Hunk, HunkIndex } from "../../crit/hunkIndex";
import type { HunkRef, Story } from "../../crit/story";

export interface ResolvedHunk {
  readonly filePath: string;
  readonly oldStart: number;
  /** undefined when the diff moved on since the story. */
  readonly newStart?: number;
  readonly newLength?: number;
  readonly status?: string;
}

/** A hunk the current diff still has, so it has a line to open. */
export type PlacedHunk = ResolvedHunk & { readonly newStart: number };

export function isPlaced(hunk: ResolvedHunk): hunk is PlacedHunk {
  return hunk.newStart !== undefined;
}

export interface ResolvedChapter {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly diagram?: string;
  readonly hunks: readonly ResolvedHunk[];
}

interface ResolvedSupport {
  readonly reason: string;
  readonly hunks: readonly ResolvedHunk[];
}

export interface StoryFreshness {
  readonly written: string;
  /** What no longer matches the diff; absent while the story still does. */
  readonly outdated?: string;
}

export interface ResolvedStory {
  readonly story: Story;
  readonly chapters: readonly ResolvedChapter[];
  readonly support: readonly ResolvedSupport[];
  readonly placed: number;
  readonly stale: number;
  /** Hunks of the current diff that no chapter or support group holds. */
  readonly unplaced: number;
  readonly freshness?: StoryFreshness;
}

export function resolveStoryHunks(story: Story, hunks: readonly Hunk[]): ResolvedStory {
  const index = new HunkIndex(hunks);
  let placed = 0;
  let stale = 0;
  const seen = new Set<Hunk>();
  const resolveRef = (ref: HunkRef): ResolvedHunk => {
    const hunk = index.resolve(ref.filePath, ref.oldStart);
    if (hunk === undefined) {
      stale++;
      return { filePath: ref.filePath, oldStart: ref.oldStart };
    }
    seen.add(hunk);
    placed++;
    return {
      filePath: ref.filePath,
      oldStart: ref.oldStart,
      newStart: hunk.newStart,
      newLength: hunk.newLength,
      status: hunk.status,
    };
  };
  const chapters = story.chapters.map(
    (chapter): ResolvedChapter => ({
      id: chapter.id,
      title: chapter.title,
      summary: chapter.summary,
      ...(chapter.diagram === undefined ? {} : { diagram: chapter.diagram }),
      hunks: chapter.hunkRefs.map(resolveRef),
    }),
  );
  const support = story.support.map(
    (group): ResolvedSupport => ({ reason: group.reason, hunks: group.hunkRefs.map(resolveRef) }),
  );
  return { story, chapters, support, placed, stale, unplaced: Math.max(0, hunks.length - seen.size) };
}

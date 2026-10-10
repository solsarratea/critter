import type { Story } from "../../crit/story";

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

export interface ResolvedSupport {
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
  readonly writtenHead?: string;
}

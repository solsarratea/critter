import { isPlaced, type PlacedHunk, type ResolvedHunk, type ResolvedStory } from "./resolvedStory";
import { walkOrder } from "./storyWalk";

export interface StoryNote {
  readonly filePath: string;
  readonly line: number;
  readonly label: string;
  readonly heading: string;
  readonly body: string;
  readonly hunk?: { readonly chapterId: string; readonly oldStart: number };
}

export function storyNotes(resolved: ResolvedStory): readonly StoryNote[] {
  const notes: StoryNote[] = [];
  for (const stop of walkOrder(resolved)) {
    const chapter = resolved.chapters[stop.chapterIndex];
    if (chapter === undefined) continue;
    notes.push({
      filePath: stop.hunk.filePath,
      line: noteLine(stop.hunk.newStart),
      label: `Story · chapter ${stop.chapterIndex + 1}/${stop.chapterCount} · hunk ${stop.hunkIndex + 1}/${stop.hunkCount}`,
      heading: chapter.title,
      body: stop.hunkIndex === 0 ? chapter.summary : "",
      hunk: { chapterId: stop.chapterId, oldStart: stop.hunk.oldStart },
    });
  }
  for (const group of resolved.support) {
    for (const [filePath, first] of firstHunkPerFile(group.hunks)) {
      notes.push({
        filePath,
        line: noteLine(first.newStart),
        label: "Story · supporting change",
        heading: "Supporting change",
        body: group.reason,
      });
    }
  }
  return notes;
}

function firstHunkPerFile(hunks: readonly ResolvedHunk[]): readonly [string, PlacedHunk][] {
  const byFile = new Map<string, PlacedHunk>();
  for (const hunk of hunks.filter(isPlaced)) {
    const first = byFile.get(hunk.filePath);
    if (first === undefined || hunk.newStart < first.newStart) byFile.set(hunk.filePath, hunk);
  }
  return [...byFile];
}

function noteLine(newStart: number): number {
  return Math.max(0, newStart - 2);
}

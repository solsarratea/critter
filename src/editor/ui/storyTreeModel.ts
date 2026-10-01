import type { ReviewFile } from "../../crit/reviewFile";
import type { Story } from "../../crit/story";

export interface ResolvedHunk {
  readonly filePath: string;
  readonly oldStart: number;
  /** undefined when the diff moved on since the story. */
  readonly newStart?: number;
  readonly newLength?: number;
  readonly status?: string;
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

export interface ResolvedStory {
  readonly story: Story;
  readonly chapters: readonly ResolvedChapter[];
  readonly support: readonly ResolvedSupport[];
  readonly placed: number;
  readonly stale: number;
}

export type StoryNode =
  | { readonly kind: "coverage"; readonly label: string }
  | { readonly kind: "prologue"; readonly title: string; readonly children: readonly StoryNode[] }
  | { readonly kind: "text"; readonly label: string; readonly detail?: string }
  | {
      readonly kind: "chapter";
      readonly index: number;
      readonly chapter: ResolvedChapter;
      readonly openComments: number;
      readonly read: boolean;
      readonly children: readonly StoryNode[];
    }
  | { readonly kind: "hunk"; readonly hunk: ResolvedHunk; readonly openComments: number }
  | { readonly kind: "support"; readonly hunkCount: number; readonly children: readonly StoryNode[] };

export function storyTreeModel(
  resolved: ResolvedStory | undefined,
  review: ReviewFile | undefined,
  readChapters: ReadonlySet<string> = new Set(),
): readonly StoryNode[] {
  if (resolved === undefined) return [];
  const { story } = resolved;
  const nodes: StoryNode[] = [];
  const coverage = story.coverage;
  if (coverage !== undefined && (!coverage.ok || coverage.autoRepaired)) {
    nodes.push({
      kind: "coverage",
      label: `${coverage.placed}/${coverage.indexed} hunks placed${coverage.autoRepaired ? ", auto-repaired into support" : ""}${coverage.missing.length > 0 ? `, ${coverage.missing.length} missing` : ""}`,
    });
  }
  const prologueChildren: StoryNode[] = [{ kind: "text", label: story.prologue.overview }];
  if (story.prologue.motivation !== undefined)
    prologueChildren.push({ kind: "text", label: story.prologue.motivation, detail: "why" });
  for (const change of story.prologue.keyChanges)
    prologueChildren.push({ kind: "text", label: change, detail: "change" });
  for (const risk of story.prologue.risks) prologueChildren.push({ kind: "text", label: risk, detail: "risk" });
  nodes.push({ kind: "prologue", title: story.prologue.title, children: prologueChildren });
  resolved.chapters.forEach((chapter, i) => {
    const children = chapter.hunks.map(
      (hunk): StoryNode => ({ kind: "hunk", hunk, openComments: openCommentsIn(review, hunk) }),
    );
    nodes.push({
      kind: "chapter",
      index: i + 1,
      chapter,
      openComments: children.reduce((n, c) => n + (c.kind === "hunk" ? c.openComments : 0), 0),
      read: readChapters.has(chapter.id),
      children,
    });
  });
  const supportHunks = resolved.support.flatMap((g) =>
    g.hunks.map((hunk): StoryNode => ({ kind: "hunk", hunk, openComments: openCommentsIn(review, hunk) })),
  );
  if (supportHunks.length > 0) nodes.push({ kind: "support", hunkCount: supportHunks.length, children: supportHunks });
  return nodes;
}

function openCommentsIn(review: ReviewFile | undefined, hunk: ResolvedHunk): number {
  if (review === undefined || hunk.newStart === undefined) return 0;
  const start = hunk.newStart;
  const end = start + Math.max(1, hunk.newLength ?? 1) - 1;
  return review.comments.filter(
    (c) =>
      !c.resolved &&
      c.path === hunk.filePath &&
      (c.scope === "file" ? hunk.oldStart === 0 : c.startLine >= start && c.startLine <= end),
  ).length;
}

export function chapterOf(node: unknown): { readonly id: string; readonly read: boolean } | undefined {
  if (typeof node !== "object" || node === null || !("kind" in node) || node.kind !== "chapter") return undefined;
  const { chapter, read } = node as Extract<StoryNode, { kind: "chapter" }>;
  return { id: chapter.id, read };
}

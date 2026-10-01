import type { WalkStop } from "../editor/storyWalk";
import type { ResolvedHunk, ResolvedStory } from "./storyTreeModel";

export interface StoryMarkdownOptions {
  readonly readChapters: ReadonlySet<string>;
  readonly current?: WalkStop;
  readonly linkFor: (hunk: ResolvedHunk & { newStart: number }) => string;
}

export function storyMarkdown(resolved: ResolvedStory, options: StoryMarkdownOptions): string {
  const { story, chapters } = resolved;
  const out: string[] = [`# ${story.prologue.title || "Story"}`, "", story.prologue.overview, ""];
  if (story.prologue.motivation !== undefined) out.push(story.prologue.motivation, "");
  if (story.prologue.keyChanges.length > 0)
    out.push("## Key changes", "", ...story.prologue.keyChanges.map((c) => `- ${c}`), "");
  if (story.prologue.risks.length > 0) out.push("## Risks", "", ...story.prologue.risks.map((r) => `- ${r}`), "");
  if (story.prologue.diagram !== undefined) out.push("```mermaid", story.prologue.diagram, "```", "");
  out.push("## Chapters", "");
  chapters.forEach((chapter, i) => {
    const placed = chapter.hunks.filter((h) => h.newStart !== undefined).length;
    const flags = [
      options.readChapters.has(chapter.id) ? "read" : undefined,
      options.current?.chapterId === chapter.id ? "current" : undefined,
    ].filter((f) => f !== undefined);
    out.push(
      `${i + 1}. [${chapter.title}](#${anchor(i, chapter.title)}) — ${placed}/${chapter.hunks.length} hunks${flags.length > 0 ? ` · ${flags.join(", ")}` : ""}`,
    );
  });
  out.push("");
  chapters.forEach((chapter, i) => {
    out.push(`## ${i + 1}. ${chapter.title}`, "", chapter.summary, "");
    if (chapter.diagram !== undefined) out.push("```mermaid", chapter.diagram, "```", "");
    for (const hunk of chapter.hunks) {
      out.push(
        hunk.newStart === undefined
          ? `- ${hunk.filePath} (stale)`
          : `- [${hunk.filePath}:${hunk.newStart}](${options.linkFor({ ...hunk, newStart: hunk.newStart })})${hunk.status === undefined ? "" : ` · ${hunk.status}`}`,
      );
    }
    out.push("");
  });
  const supportHunks = resolved.support.flatMap((g) => g.hunks.map((h) => ({ reason: g.reason, hunk: h })));
  if (supportHunks.length > 0) {
    out.push("## Supporting changes", "");
    for (const { reason, hunk } of supportHunks) {
      out.push(
        hunk.newStart === undefined
          ? `- ${hunk.filePath} (stale) — ${reason}`
          : `- [${hunk.filePath}:${hunk.newStart}](${options.linkFor({ ...hunk, newStart: hunk.newStart })}) — ${reason}`,
      );
    }
    out.push("");
  }
  return out.join("\n");
}

// the heading anchor the markdown preview generates
function anchor(index: number, title: string): string {
  return `${index + 1}-${title}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

import type { WalkStop } from "../storyWalk";
import type { ResolvedHunk, ResolvedStory } from "./storyTreeModel";

export interface StoryMarkdownOptions {
  readonly readChapters: ReadonlySet<string>;
  readonly current?: WalkStop;
  readonly linkFor: (hunk: ResolvedHunk & { newStart: number }) => string;
}

export function storyMarkdown(resolved: ResolvedStory, options: StoryMarkdownOptions): string {
  const { story, chapters } = resolved;
  const out: string[] = [`# ${inline(story.prologue.title) || "Story"}`, "", prose(story.prologue.overview), ""];
  if (story.prologue.motivation !== undefined) out.push(prose(story.prologue.motivation), "");
  if (story.prologue.keyChanges.length > 0)
    out.push("## Key changes", "", ...story.prologue.keyChanges.map((c) => `- ${prose(c)}`), "");
  if (story.prologue.risks.length > 0)
    out.push("## Risks", "", ...story.prologue.risks.map((r) => `- ${prose(r)}`), "");
  if (story.prologue.diagram !== undefined) out.push(...fenced(story.prologue.diagram), "");
  out.push("## Chapters", "");
  chapters.forEach((chapter, i) => {
    const placed = chapter.hunks.filter((h) => h.newStart !== undefined).length;
    const flags = [
      options.readChapters.has(chapter.id) ? "read" : undefined,
      options.current?.chapterId === chapter.id ? "current" : undefined,
    ].filter((f) => f !== undefined);
    out.push(
      `${i + 1}. [${inline(chapter.title)}](#${anchor(i, chapter.title)}) — ${placed}/${chapter.hunks.length} hunks${flags.length > 0 ? ` · ${flags.join(", ")}` : ""}`,
    );
  });
  out.push("");
  chapters.forEach((chapter, i) => {
    out.push(`## ${i + 1}. ${inline(chapter.title)}`, "", prose(chapter.summary), "");
    if (chapter.diagram !== undefined) out.push(...fenced(chapter.diagram), "");
    for (const hunk of chapter.hunks) {
      out.push(
        hunk.newStart === undefined
          ? `- ${inline(hunk.filePath)} (stale)`
          : `- [${inline(hunk.filePath)}:${hunk.newStart}](${target(options.linkFor({ ...hunk, newStart: hunk.newStart }))})${hunk.status === undefined ? "" : ` · ${hunk.status}`}`,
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
          ? `- ${inline(hunk.filePath)} (stale) — ${prose(reason)}`
          : `- [${inline(hunk.filePath)}:${hunk.newStart}](${target(options.linkFor({ ...hunk, newStart: hunk.newStart }))}) — ${prose(reason)}`,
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

// Story text comes from an agent or a review file: it is shown, never trusted. The
// preview would otherwise render its HTML and follow its links (`command:` included).

/** One line of literal text: every markdown and HTML marker escaped. */
function inline(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").replace(/[\\`*_[\]<>()#!|~]/g, "\\$&");
}

/** Prose keeps its emphasis, lists and code, but not HTML, links or images. */
function prose(text: string): string {
  let out = "";
  let last = 0;
  for (const code of text.matchAll(/(`+)[\s\S]*?[^`]\1(?!`)/g)) {
    out += defuse(text.slice(last, code.index)) + code[0];
    last = code.index + code[0].length;
  }
  return out + defuse(text.slice(last));
}

function defuse(text: string): string {
  return text.replace(/</g, "\\<").replace(/\](?=[(:[])/g, "]\\");
}

/** A mermaid block whose fence is longer than any backtick run inside the diagram. */
function fenced(diagram: string): string[] {
  const longest = Math.max(2, ...Array.from(diagram.matchAll(/`+/g), (run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  return [`${fence}mermaid`, diagram, fence];
}

function target(link: string): string {
  return link.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20");
}

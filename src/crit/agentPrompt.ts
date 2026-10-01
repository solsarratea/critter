import { lineRangeLabel, type ReviewComment } from "./reviewFile";

export interface AgentPromptOptions {
  readonly agentName: string;
  readonly onlyId?: string;
}

export type AgentPrompt =
  | { readonly kind: "ok"; readonly prompt: string; readonly ids: readonly string[] }
  | { readonly kind: "no-comments" };

export function promptPointer(promptPath: string): string {
  return `Read ${promptPath} in this repository and follow the instructions in it.`;
}

export function agentPrompt(comments: readonly ReviewComment[], options: AgentPromptOptions): AgentPrompt {
  const open = comments.filter((c) => !c.resolved && (options.onlyId === undefined || c.id === options.onlyId));
  if (open.length === 0) return { kind: "no-comments" };
  const lines = [
    options.onlyId === undefined
      ? "Address the unresolved crit review comments in this repository."
      : "Address this crit review comment in this repository.",
    "",
    "Comments (id, location, body):",
    ...open.map(describe),
    "",
    "For each comment:",
    "1. Read the file at the given lines (run `crit comments --json` for the exact anchor text if lines have shifted).",
    "2. Make the change the reviewer asks for in the source file.",
    `3. Reply with what you did: crit comment --reply-to <id> --path <path> --author '${options.agentName}' '<reply>'`,
    "   (review-level comments have no --path).",
    "",
    "Rules: do not pass --resolve, resolving is the reviewer's call; do not run crit share or crit push;",
    "do not edit crit's review file directly. Finish with a short summary of the changes.",
  ];
  return { kind: "ok", prompt: lines.join("\n"), ids: open.map((c) => c.id) };
}

function describe(c: ReviewComment): string {
  const where =
    c.scope === "review"
      ? "review-level"
      : c.scope === "file"
        ? `file ${c.path ?? ""}`
        : `${c.path ?? ""}:${lineRangeLabel(c.startLine, c.endLine)}`;
  const replies =
    c.replies.length > 0 ? ` [${c.replies.length} earlier repl${c.replies.length === 1 ? "y" : "ies"}]` : "";
  return `- ${c.id} (${where})${replies}: ${printable(c.body).replace(/\s*\n\s*/g, " ")}`;
}

/** Drops control characters (escape sequences included); keeps tab and newline. */
function printable(text: string): string {
  return Array.from(text)
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return ch === "\n" || ch === "\t" || (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f));
    })
    .join("");
}

export interface StoryAuthorPaths {
  readonly guidePath: string;
  readonly prepPath: string;
  readonly storyPath: string;
}

export function storyAuthorPrompt(paths: StoryAuthorPaths): string {
  return [
    "Author a crit story for this repository.",
    "",
    `1. Read ${paths.guidePath} (in this repository): the authoring rules and the exact JSON shape (prologue, chapters, support).`,
    `2. Read ${paths.prepPath}: every hunk of the diff with its (file_path, old_start) id.`,
    `3. Write the story JSON to ${paths.storyPath}. Cluster hunks by theme, not by file; every hunk`,
    "   appears exactly once in chapters or support; key_changes and risks must be non-empty;",
    "   reference hunks only by the (file_path, old_start) pairs from the prep file.",
    `4. Run: crit story --story-file ${paths.storyPath} --no-open`,
    "   If it prints ok:false with duplicated or missing hunks, fix the JSON and run it again.",
    "",
    "Rules: do not run bare crit and do not wait for Finish Review; do not run crit comment,",
    "crit share or crit push. Stop after a successful ingest and report the coverage line.",
  ].join("\n");
}

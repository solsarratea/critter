import { lineRangeLabel, type ReviewComment } from "./reviewFile";

export interface AgentPromptOptions {
  readonly agentName: string;
  readonly onlyId?: string;
}

export type AgentPrompt =
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ok"; readonly prompt: string; readonly ids: readonly string[] }
  | { readonly kind: "no-comments" }
  | { readonly kind: "awaiting-reviewer"; readonly ids: readonly string[] };

export function promptPointer(promptPath: string): string {
  return `Read ${promptPath} in this repository and follow the instructions in it.`;
}

function needsAgent(comment: ReviewComment, agentName: string): boolean {
  return !comment.resolved && comment.replies[comment.replies.length - 1]?.author !== agentName;
}

export function agentPrompt(comments: readonly ReviewComment[], options: AgentPromptOptions): AgentPrompt {
  const open = comments.filter((c) => !c.resolved && (options.onlyId === undefined || c.id === options.onlyId));
  if (open.length === 0) return { kind: "no-comments" };
  // The author appears in a command example in the agent's instructions.
  if (
    typeof options.agentName !== "string" ||
    !options.agentName.trim() ||
    !/^[\p{L}\p{M}\p{N} ._-]+$/u.test(options.agentName)
  ) {
    return {
      kind: "failed",
      message: "Set crit.agentName to a name using letters, numbers, spaces, dots, underscores or hyphens.",
    };
  }
  const toSend = options.onlyId === undefined ? open.filter((c) => needsAgent(c, options.agentName)) : open;
  if (toSend.length === 0) return { kind: "awaiting-reviewer", ids: open.map((c) => c.id) };
  const lines = [
    options.onlyId === undefined
      ? "Address the unresolved crit review comments in this repository."
      : "Address this crit review comment in this repository.",
    ...(options.onlyId === undefined
      ? ["Comments that you answered last, with no new reply from the reviewer, are left out."]
      : []),
    "",
    "Comments (id, location, body), each with its latest reply when it has one:",
    ...toSend.flatMap((c) => (c.replies.length === 0 ? [describe(c)] : [describe(c), latestReply(c)])),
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
  return { kind: "ok", prompt: lines.join("\n"), ids: toSend.map((c) => c.id) };
}

function latestReply(c: ReviewComment): string {
  const reply = c.replies[c.replies.length - 1];
  if (reply === undefined) return "    (no replies)";
  return `    latest reply (${oneLine(reply.author)}): ${oneLine(reply.body)}`;
}

function describe(c: ReviewComment): string {
  const file = oneLine(c.path ?? "");
  const where =
    c.scope === "review"
      ? "review-level"
      : c.scope === "file"
        ? `file ${file}`
        : `${file}:${lineRangeLabel(c.startLine, c.endLine)}`;
  const replies =
    c.replies.length > 0 ? ` [${c.replies.length} earlier repl${c.replies.length === 1 ? "y" : "ies"}]` : "";
  return `- ${oneLine(c.id)} (${where})${replies}: ${oneLine(c.body)}`;
}

/** Review text stays on its own line, so it cannot add a line that looks like an instruction of Critter. */
function oneLine(text: string): string {
  return printable(text).replace(/\s*[\n\u2028\u2029]\s*/g, " ");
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

export function storyAuthorPrompt(paths: StoryAuthorPaths, replace = false): string {
  return [
    "Author a crit story for this repository.",
    "",
    `1. Read ${paths.guidePath} (in this repository): the authoring rules and the exact JSON shape (prologue, chapters, support).`,
    `2. Read ${paths.prepPath}: every hunk of the diff with its (file_path, old_start) id.`,
    `3. Write the story JSON to ${paths.storyPath}. Cluster hunks by theme, not by file; every hunk`,
    "   appears exactly once in chapters or support; key_changes and risks must be non-empty;",
    "   reference hunks only by the (file_path, old_start) pairs from the prep file.",
    `4. Run: crit story --story-file ${paths.storyPath} --no-open${replace ? " --refresh" : ""}`,
    "   If it prints ok:false with duplicated or missing hunks, fix the JSON and run it again.",
    "",
    "Rules: do not run bare crit and do not wait for Finish Review; do not run crit comment,",
    "crit share or crit push. Stop after a successful ingest and report the coverage line.",
  ].join("\n");
}

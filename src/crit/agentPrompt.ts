import { lineRangeLabel, type ReviewComment } from "./reviewFile";

export interface AgentPromptOptions {
  readonly agentName: string;
  readonly onlyId?: string;
  readonly earlier?: ReadonlyMap<string, number>;
  readonly round?: number;
}

export type AgentPrompt =
  | { readonly kind: "ok"; readonly prompt: string; readonly ids: readonly string[] }
  | { readonly kind: "no-comments" }
  | { readonly kind: "awaiting-reviewer"; readonly ids: readonly string[] };

export function promptPointer(promptPath: string): string {
  return `Read ${promptPath} in this repository and follow the instructions in it.`;
}

export function agentPrompt(comments: readonly ReviewComment[], options: AgentPromptOptions): AgentPrompt {
  const open = comments.filter((c) => !c.resolved && (options.onlyId === undefined || c.id === options.onlyId));
  if (open.length === 0) return { kind: "no-comments" };
  const earlier = options.earlier ?? new Map<string, number>();
  const round = earlier.size === 0 ? 1 : Math.max(2, options.round ?? 2);
  const sorted = sortByRound(open, earlier, options);
  const toSend = [...sorted.fresh, ...sorted.followUp, ...sorted.again, ...sorted.unanswered];
  if (toSend.length === 0) return { kind: "awaiting-reviewer", ids: sorted.answered.map((c) => c.id) };
  const lines = [
    ...(round === 1 ? firstRoundHeader(open, options) : laterRoundHeader(round, sorted)),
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

interface SortedComments {
  readonly fresh: ReviewComment[];
  readonly followUp: ReviewComment[];
  readonly again: ReviewComment[];
  readonly unanswered: ReviewComment[];
  readonly answered: ReviewComment[];
}

function sortByRound(
  open: readonly ReviewComment[],
  earlier: ReadonlyMap<string, number>,
  options: AgentPromptOptions,
): SortedComments {
  const sorted: SortedComments = { fresh: [], followUp: [], again: [], unanswered: [], answered: [] };
  for (const c of open) {
    const seen = earlier.get(c.id);
    const agentSpokeLast = c.replies[c.replies.length - 1]?.author === options.agentName;
    if (seen === undefined) sorted.fresh.push(c);
    else if (agentSpokeLast) (options.onlyId === undefined ? sorted.answered : sorted.again).push(c);
    else if (c.replies.length > seen) sorted.followUp.push(c);
    else sorted.unanswered.push(c);
  }
  return sorted;
}

function firstRoundHeader(open: readonly ReviewComment[], options: AgentPromptOptions): string[] {
  return [
    options.onlyId === undefined
      ? "Address the unresolved crit review comments in this repository."
      : "Address this crit review comment in this repository.",
    "",
    "Comments (id, location, body):",
    ...open.map(describe),
  ];
}

function laterRoundHeader(round: number, sorted: SortedComments): string[] {
  const section = (title: string, group: readonly ReviewComment[], quoteLatest: boolean): string[] =>
    group.length === 0
      ? []
      : ["", title, ...group.flatMap((c) => (quoteLatest ? [describe(c), latestReply(c)] : [describe(c)]))];
  return [
    `Round ${round} of crit review comments in this repository, in the same session as the earlier rounds.`,
    "The reviewer read your replies. Comments you answered that got no new reply are left out.",
    ...section("New comments (id, location, body):", sorted.fresh, false),
    ...section("Comments you answered before; the reviewer replied again:", sorted.followUp, true),
    ...section("Handed to you again by the reviewer, although you replied:", sorted.again, true),
    ...section("Still open from the last round, no reply from you yet:", sorted.unanswered, false),
  ];
}

function latestReply(c: ReviewComment): string {
  const reply = c.replies[c.replies.length - 1];
  if (reply === undefined) return "    (no replies)";
  return `    latest reply (${printable(reply.author)}): ${printable(reply.body).replace(/\s*\n\s*/g, " ")}`;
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

import type { ReviewComment } from "./reviewFile";

export interface AgentPromptOptions {
  readonly agentName: string;
  /** When set, only this comment is handed over. */
  readonly onlyId?: string;
}

export type AgentPrompt =
  | { readonly kind: "ok"; readonly prompt: string; readonly ids: readonly string[] }
  | { readonly kind: "no-comments" };

/** The instruction handed to the agent CLI. crit's own rules for agents apply: reply
 *  through `crit comment --reply-to`, never resolve, never share or push. */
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
        : `${c.path ?? ""}:${c.startLine === c.endLine ? c.startLine : `${c.startLine}-${c.endLine}`}`;
  const replies =
    c.replies.length > 0 ? ` [${c.replies.length} earlier repl${c.replies.length === 1 ? "y" : "ies"}]` : "";
  return `- ${c.id} (${where})${replies}: ${c.body.replace(/\s*\n\s*/g, " ")}`;
}

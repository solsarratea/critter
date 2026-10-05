import type { ReviewComment } from "../../crit/reviewFile";

/** 0-indexed. */
export interface LineSpan {
  readonly start: number;
  readonly end: number;
}

export function threadLines(startLine: number, endLine: number): LineSpan {
  const start = Math.max(0, Math.floor(startLine) - 1);
  const end = Math.max(start, Math.floor(endLine) - 1);
  return { start, end };
}

interface ThreadItem {
  readonly id: string;
  readonly body: string;
  readonly author: string;
  readonly createdAt?: string;
}

export interface ThreadModel {
  readonly id: string;
  readonly path: string;
  readonly lines: LineSpan;
  readonly resolved: boolean;
  readonly anchor?: string;
  readonly label: string;
  /** Comment first, then replies. */
  readonly items: readonly ThreadItem[];
}

/** undefined for comments without a line. */
export function threadModel(comment: ReviewComment): ThreadModel | undefined {
  if (comment.scope !== "line" || comment.path === undefined) return undefined;
  const labels: string[] = [];
  if (comment.reviewRound !== undefined) labels.push(`round ${comment.reviewRound}`);
  if (comment.drifted) labels.push("drifted");
  const author = (name: string): string => (name === "" ? "unknown" : name);
  return {
    id: comment.id,
    path: comment.path,
    lines: threadLines(comment.startLine, comment.endLine),
    resolved: comment.resolved,
    label: labels.join(" · "),
    ...(comment.anchor === undefined ? {} : { anchor: comment.anchor }),
    items: [
      { id: comment.id, body: comment.body, author: author(comment.author), ...at(comment.createdAt) },
      ...comment.replies.map((r) => ({ id: r.id, body: r.body, author: author(r.author), ...at(r.createdAt) })),
    ],
  };
}

function at(createdAt: string | undefined): { createdAt?: string } {
  return createdAt === undefined ? {} : { createdAt };
}

import type { ReviewComment, ReviewFile } from "./reviewFile";

export interface ReviewDiff {
  readonly added: readonly ReviewComment[];
  readonly updated: readonly ReviewComment[];
  readonly removed: readonly string[];
}

export function diffReviews(prev: ReviewFile | undefined, next: ReviewFile | undefined): ReviewDiff {
  const before = new Map((prev?.comments ?? []).map((c) => [c.id, c]));
  const added: ReviewComment[] = [];
  const updated: ReviewComment[] = [];
  for (const comment of next?.comments ?? []) {
    const old = before.get(comment.id);
    if (old === undefined) added.push(comment);
    else if (fingerprint(old) !== fingerprint(comment)) updated.push(comment);
    before.delete(comment.id);
  }
  return { added, updated, removed: [...before.keys()] };
}

function fingerprint(c: ReviewComment): string {
  return JSON.stringify([
    c.scope,
    c.path,
    c.startLine,
    c.endLine,
    c.body,
    c.author,
    c.anchor,
    c.resolved,
    c.drifted,
    c.reviewRound,
    c.replies.map((r) => [r.id, r.body, r.author]),
  ]);
}

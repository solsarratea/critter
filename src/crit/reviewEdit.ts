import type { ParseResult } from "./cli";
import type { ReviewFile } from "./reviewFile";

export type CommentLocation =
  | { readonly kind: "comment"; readonly id: string; readonly path?: string }
  | { readonly kind: "reply"; readonly id: string; readonly parentId: string; readonly path?: string };

export function locateComment(review: ReviewFile, id: string): CommentLocation | undefined {
  for (const comment of review.comments) {
    const path = comment.scope === "review" || comment.path === undefined ? {} : { path: comment.path };
    if (comment.id === id) return { kind: "comment", id, ...path };
    for (const reply of comment.replies) {
      if (reply.id === id) return { kind: "reply", id, parentId: comment.id, ...path };
    }
  }
  return undefined;
}

export interface DaemonRequest {
  readonly method: "PUT";
  readonly path: string;
  readonly body: string;
}

export function daemonEditRequest(location: CommentLocation, body: string): DaemonRequest {
  const parent = location.kind === "reply" ? location.parentId : location.id;
  const base =
    location.path === undefined
      ? `/api/review-comment/${encodeURIComponent(parent)}`
      : `/api/comment/${encodeURIComponent(parent)}`;
  const route = location.kind === "reply" ? `${base}/replies/${encodeURIComponent(location.id)}` : base;
  const query = location.path === undefined ? "" : `?path=${encodeURIComponent(location.path)}`;
  return { method: "PUT", path: `${route}${query}`, body: JSON.stringify({ body }) };
}

export function critTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function editBody(text: string, id: string, body: string, now: string): ParseResult<string> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error: unknown) {
    return { ok: false, reason: `review file is not JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!isRecord(raw)) return { ok: false, reason: "review file is not an object" };
  const candidates = [...asArray(raw["review_comments"])];
  const files = raw["files"];
  if (isRecord(files)) {
    for (const file of Object.values(files)) {
      if (isRecord(file)) candidates.push(...asArray(file["comments"]));
    }
  }
  const target = candidates.flatMap((comment) => (isRecord(comment) ? [comment, ...asArray(comment["replies"])] : []));
  const match = target.find((entry): entry is Record<string, unknown> => isRecord(entry) && entry["id"] === id);
  if (match === undefined) return { ok: false, reason: `comment ${id} is not in the review` };
  match["body"] = body;
  match["updated_at"] = now;
  raw["updated_at"] = now;
  return { ok: true, value: `${JSON.stringify(raw, null, 2)}\n` };
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

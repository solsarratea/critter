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
  readonly method: "PUT" | "DELETE" | "POST";
  readonly path: string;
  readonly body: string;
}

// crit internal/server/server.go: file comments under /api/comment/<id>?path=…,
// review-level ones under /api/review-comment/<id>; replies and resolve are sub-routes
function commentRoute(location: CommentLocation, suffix = ""): string {
  const parent = location.kind === "reply" ? location.parentId : location.id;
  const base =
    location.path === undefined
      ? `/api/review-comment/${encodeURIComponent(parent)}`
      : `/api/comment/${encodeURIComponent(parent)}`;
  const route = location.kind === "reply" ? `${base}/replies/${encodeURIComponent(location.id)}` : base;
  const query = location.path === undefined ? "" : `?path=${encodeURIComponent(location.path)}`;
  return `${route}${suffix}${query}`;
}

export function daemonEditRequest(location: CommentLocation, body: string): DaemonRequest {
  return { method: "PUT", path: commentRoute(location), body: JSON.stringify({ body }) };
}

export function daemonDeleteRequest(location: CommentLocation): DaemonRequest {
  return { method: "DELETE", path: commentRoute(location), body: "" };
}

export function daemonResolveRequest(location: CommentLocation, resolved: boolean): DaemonRequest {
  return { method: "PUT", path: commentRoute(location, "/resolve"), body: JSON.stringify({ resolved }) };
}

export function daemonFinishRequest(): DaemonRequest {
  return { method: "POST", path: "/api/finish", body: "{}" };
}

/** `approved` from the finish answer; undefined when the answer is not one. */
export function parseFinish(body: string): boolean | undefined {
  try {
    const raw: unknown = JSON.parse(body);
    return isRecord(raw) && typeof raw["approved"] === "boolean" ? raw["approved"] : undefined;
  } catch {
    return undefined;
  }
}

export function critTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function editBody(text: string, id: string, body: string, now: string): ParseResult<string> {
  return change(text, id, now, ({ entry }) => {
    entry["body"] = body;
    entry["updated_at"] = now;
  });
}

export function deleteComment(text: string, id: string, now: string): ParseResult<string> {
  return change(text, id, now, ({ list, index }) => {
    list.splice(index, 1);
  });
}

/** Mirrors crit: resolving stamps the current round, un-resolving clears it. */
export function setResolved(text: string, id: string, resolved: boolean, now: string): ParseResult<string> {
  return change(text, id, now, ({ entry, review, isReply }) => {
    if (isReply) throw new Error("a reply cannot be resolved");
    entry["resolved"] = resolved;
    if (resolved) entry["resolved_round"] = typeof review["review_round"] === "number" ? review["review_round"] : 0;
    else delete entry["resolved_round"];
    entry["updated_at"] = now;
  });
}

interface Found {
  readonly review: Record<string, unknown>;
  readonly entry: Record<string, unknown>;
  readonly list: unknown[];
  readonly index: number;
  readonly isReply: boolean;
}

// Every other byte of structure, key order and unknown fields survive.
function change(text: string, id: string, now: string, apply: (found: Found) => void): ParseResult<string> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error: unknown) {
    return { ok: false, reason: `review file is not JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!isRecord(raw)) return { ok: false, reason: "review file is not an object" };
  const found = find(raw, id);
  if (found === undefined) return { ok: false, reason: `comment ${id} is not in the review` };
  try {
    apply(found);
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  raw["updated_at"] = now;
  return { ok: true, value: `${JSON.stringify(raw, null, 2)}\n` };
}

function find(review: Record<string, unknown>, id: string): Found | undefined {
  const lists: unknown[][] = [];
  if (Array.isArray(review["review_comments"])) lists.push(review["review_comments"]);
  const files = review["files"];
  if (isRecord(files)) {
    for (const file of Object.values(files)) {
      if (isRecord(file) && Array.isArray(file["comments"])) lists.push(file["comments"]);
    }
  }
  for (const list of lists) {
    for (const [index, entry] of list.entries()) {
      if (!isRecord(entry)) continue;
      if (entry["id"] === id) return { review, entry, list, index, isReply: false };
      const replies = entry["replies"];
      if (!Array.isArray(replies)) continue;
      for (const [replyIndex, reply] of replies.entries()) {
        if (isRecord(reply) && reply["id"] === id)
          return { review, entry: reply, list: replies, index: replyIndex, isReply: true };
      }
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

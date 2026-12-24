// Shape: crit 0.20.1 internal/session/session.go
import { isRepoRelative, type ParseResult } from "./cli";
import { errorMessage } from "./errors";
import { defined, isRecord, optionalArray, optionalNumber, optionalString, parseRecord, requireString } from "./record";

type CommentScope = "line" | "file" | "review";

interface ReviewReply {
  readonly id: string;
  readonly body: string;
  readonly author: string;
  readonly createdAt?: string;
}

export interface ReviewComment {
  readonly id: string;
  readonly scope: CommentScope;
  readonly path?: string;
  /** 1-indexed; 0 for file- and review-level. */
  readonly startLine: number;
  readonly endLine: number;
  readonly body: string;
  readonly author: string;
  /** Commented lines as they were; re-anchors after edits. */
  readonly anchor?: string;
  readonly quote?: string;
  readonly resolved: boolean;
  readonly drifted: boolean;
  readonly reviewRound?: number;
  readonly createdAt?: string;
  readonly replies: readonly ReviewReply[];
}

export interface ReviewFile {
  readonly branch: string;
  readonly baseRef?: string;
  readonly reviewRound: number;
  readonly updatedAt?: string;
  /** crit's order: review-level, then per file. */
  readonly comments: readonly ReviewComment[];
  readonly fileStatus: ReadonlyMap<string, string>;
  readonly story?: unknown;
}

export function missingCommentFiles(
  comments: readonly ReviewComment[],
  exists: (path: string) => boolean,
): Map<string, string[]> {
  const byPath = new Map<string, string[]>();
  for (const { id, path, resolved } of comments) {
    if (resolved || path === undefined) continue;
    const ids = byPath.get(path);
    if (ids) ids.push(id);
    else byPath.set(path, [id]);
  }
  for (const path of byPath.keys()) if (exists(path)) byPath.delete(path);
  return byPath;
}

export function openCount(review: ReviewFile): number {
  return review.comments.filter((c) => !c.resolved).length;
}

/** "5" or "5-7" (any separator), the way every surface names a line span. */
export function lineRangeLabel(startLine: number, endLine: number, separator = "-"): string {
  return startLine === endLine ? String(startLine) : `${startLine}${separator}${endLine}`;
}

export function parseReview(text: string): ParseResult<ReviewFile> {
  try {
    const raw = parseRecord(text, "review file");
    const comments: ReviewComment[] = [];
    for (const entry of optionalArray(raw, "review_comments")) {
      comments.push(parseComment(entry, "review", undefined));
    }
    const fileStatus = new Map<string, string>();
    const files = raw.files;
    if (files !== undefined) {
      if (!isRecord(files)) throw new Error("files: expected an object");
      for (const [path, file] of Object.entries(files)) {
        if (!isRecord(file)) throw new Error(`files[${path}]: expected an object`);
        if (!isRepoRelative(path)) continue; // never open or annotate a file outside the folder
        const status = file.status;
        if (typeof status === "string" && status !== "") fileStatus.set(path, status);
        for (const entry of optionalArray(file, "comments")) {
          comments.push(parseComment(entry, undefined, path));
        }
      }
    }

    const baseRef = optionalString(raw, "base_ref");
    const review: ReviewFile = {
      branch: optionalString(raw, "branch") ?? "",
      reviewRound: optionalNumber(raw, "review_round") ?? 0,
      comments,
      fileStatus,
      ...defined("baseRef", baseRef === "" ? undefined : baseRef),
      ...defined("updatedAt", optionalString(raw, "updated_at")),
      ...defined("story", raw.story),
    };
    return { ok: true, value: review };
  } catch (error: unknown) {
    return { ok: false, reason: errorMessage(error) };
  }
}

/** Same text as `crit comments --all`. */
export function formatComments(review: ReviewFile): string {
  const lines: string[] = [`${review.comments.length} comments:`, ""];
  for (const c of review.comments) {
    lines.push(`[${c.id}] ${describeScope(c)}`);
    if (c.anchor !== undefined) {
      const [first = "", ...rest] = c.anchor.split("\n");
      lines.push(`  anchor: ${first}`, ...rest.map((line) => `  ${line}`));
    }
    lines.push(`  body:   ${c.body}`);
    if (c.replies.length > 0) {
      lines.push("  replies:");
      for (const r of c.replies) lines.push(`    - [${r.id}] ${r.author}: ${r.body}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function describeScope(c: ReviewComment): string {
  switch (c.scope) {
    case "review":
      return "review";
    case "file":
      return `file ${c.path ?? ""}`;
    case "line":
      return `line ${c.path ?? ""}:${lineRangeLabel(c.startLine, c.endLine)}`;
  }
}

function parseComment(entry: unknown, forcedScope: CommentScope | undefined, path: string | undefined): ReviewComment {
  if (!isRecord(entry)) throw new Error("comment: expected an object");
  const id = requireString(entry, "id");
  const startLine = optionalNumber(entry, "start_line") ?? 0;
  const endLine = optionalNumber(entry, "end_line") ?? startLine;
  const declared = optionalString(entry, "scope");
  const scope: CommentScope =
    forcedScope ?? (declared === "file" || declared === "review" ? declared : startLine === 0 ? "file" : "line");
  const replies = optionalArray(entry, "replies").map((reply, index) => {
    if (!isRecord(reply)) throw new Error(`${id}.replies[${index}]: expected an object`);
    return {
      id: requireString(reply, "id"),
      body: optionalString(reply, "body") ?? "",
      author: optionalString(reply, "author") ?? "",
      ...defined("createdAt", optionalString(reply, "created_at")),
    };
  });
  return {
    id,
    scope,
    startLine,
    endLine,
    body: optionalString(entry, "body") ?? "",
    author: optionalString(entry, "author") ?? "",
    resolved: entry.resolved === true,
    drifted: entry.drifted === true,
    replies,
    ...defined("path", path),
    ...defined("anchor", optionalString(entry, "anchor")),
    ...defined("quote", optionalString(entry, "quote")),
    ...defined("reviewRound", optionalNumber(entry, "review_round")),
    ...defined("createdAt", optionalString(entry, "created_at")),
  };
}

/** Keeps undefined optionals absent (exactOptionalPropertyTypes). */

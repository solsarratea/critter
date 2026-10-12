import { lineRangeLabel, type ReviewComment, type ReviewFile } from "../../crit/reviewFile";

export interface CommentNode {
  readonly id: string;
  readonly path?: string;
  readonly scope: ReviewComment["scope"];
  readonly startLine: number;
  readonly endLine: number;
  readonly label: string;
  readonly detail: string;
  readonly resolved: boolean;
  readonly replies: number;
}

export interface FileNode {
  readonly path: string;
  readonly status?: string;
  readonly open: number;
  readonly total: number;
  readonly comments: readonly CommentNode[];
}

export interface CommentsTreeModel {
  readonly reviewLevel: readonly CommentNode[];
  readonly files: readonly FileNode[];
}

const PREVIEW = 60;

export function commentsTreeModel(review: ReviewFile | undefined): CommentsTreeModel {
  if (review === undefined) return { reviewLevel: [], files: [] };
  const reviewLevel: CommentNode[] = [];
  const byFile = new Map<string, CommentNode[]>();
  for (const comment of review.comments) {
    const node = toNode(comment);
    if (comment.scope === "review" || comment.path === undefined) {
      reviewLevel.push(node);
    } else {
      const list = byFile.get(comment.path) ?? [];
      list.push(node);
      byFile.set(comment.path, list);
    }
  }
  const files = [...byFile.entries()]
    .map(([path, comments]): FileNode => {
      const status = review.fileStatus.get(path);
      return {
        path,
        open: comments.filter((c) => !c.resolved).length,
        total: comments.length,
        comments,
        ...(status === undefined ? {} : { status }),
      };
    })
    .filter((f) => f.open > 0);
  return { reviewLevel, files };
}

function toNode(c: ReviewComment): CommentNode {
  const where =
    c.scope === "line" ? `L${lineRangeLabel(c.startLine, c.endLine, "–")}` : c.scope === "file" ? "file" : "review";
  const preview = c.body.replace(/\s+/g, " ").trim();
  return {
    id: c.id,
    scope: c.scope,
    startLine: c.startLine,
    endLine: c.endLine,
    label: preview.length > PREVIEW ? `${preview.slice(0, PREVIEW - 1)}…` : preview,
    detail: [where, c.author || "unknown", c.resolved ? "resolved" : undefined]
      .filter((x) => x !== undefined)
      .join(" · "),
    resolved: c.resolved,
    replies: c.replies.length,
    ...(c.path === undefined ? {} : { path: c.path }),
  };
}

import * as vscode from "vscode";
import type { ReviewDiff } from "../../crit/reviewDiff";
import { locateAnchor } from "./anchor";
import { type ThreadModel, threadModel } from "./threadModel";

export type AnchorState = "in-place" | "moved" | "drifted";

export interface CritComment extends vscode.Comment {
  readonly critId: string;
  readonly parent: vscode.CommentThread;
  readonly savedBody: string;
}

export function isCritComment(value: unknown): value is CritComment {
  return typeof value === "object" && value !== null && "critId" in value && "parent" in value && "savedBody" in value;
}

/** A thread this host created: what the comment menus hand to a command. */
export function isCommentThread(value: unknown): value is vscode.CommentThread {
  return (
    typeof value === "object" &&
    value !== null &&
    "uri" in value &&
    value.uri instanceof vscode.Uri &&
    "range" in value &&
    value.range instanceof vscode.Range &&
    "comments" in value &&
    Array.isArray(value.comments)
  );
}

/** The thread plus the typed text, what the reply box hands to a command. */
export function isCommentReply(value: unknown): value is vscode.CommentReply {
  return (
    typeof value === "object" &&
    value !== null &&
    "thread" in value &&
    isCommentThread(value.thread) &&
    "text" in value &&
    typeof value.text === "string"
  );
}

export function showComment(comment: CritComment, mode: vscode.CommentMode, body?: string): void {
  comment.mode = mode;
  comment.body = new vscode.MarkdownString(body ?? comment.savedBody);
  comment.parent.comments = [...comment.parent.comments]; // the host only re-renders on assignment
}

export async function commitEdit<T extends { readonly kind: string }>(
  comment: CritComment,
  apply: (body: string) => Promise<T>,
): Promise<T | undefined> {
  const body = editedBody(comment);
  if (body === "" || body === comment.savedBody) {
    showComment(comment, vscode.CommentMode.Preview);
    return undefined;
  }
  showComment(comment, vscode.CommentMode.Preview, body);
  const outcome = await apply(body);
  if (outcome.kind !== "ok") showComment(comment, vscode.CommentMode.Preview);
  return outcome;
}

function editedBody(comment: CritComment): string {
  return (typeof comment.body === "string" ? comment.body : comment.body.value).trim();
}

/** A thread as it is on screen now: the model's identity, with live 1-indexed lines. */
export interface ThreadSummary extends Pick<ThreadModel, "id" | "path" | "resolved"> {
  readonly startLine: number;
  readonly endLine: number;
  readonly items: number;
  readonly anchorState: AnchorState;
}

/** What commands and the API may do with the rendered threads; rendering stays with the workspace. */
export type ThreadsView = Pick<CommentRenderer, "summaries" | "identify" | "expand">;

// crit → editor: turns the parsed review into gutter threads and never writes to crit.
export class CommentRenderer implements vscode.Disposable {
  private readonly threads = new Map<
    string,
    { thread: vscode.CommentThread; model: ThreadModel; anchorState: AnchorState }
  >();

  constructor(private readonly controller: vscode.CommentController) {}

  apply(folder: vscode.Uri, diff: ReviewDiff): void {
    for (const id of diff.removed) {
      this.threads.get(id)?.thread.dispose();
      this.threads.delete(id);
    }
    for (const comment of [...diff.added, ...diff.updated]) {
      const model = threadModel(comment);
      let existing = this.threads.get(comment.id);
      if (existing !== undefined && model !== undefined && existing.model.path !== model.path) {
        existing.thread.dispose();
        existing = undefined;
      }
      if (model === undefined) {
        existing?.thread.dispose();
        this.threads.delete(comment.id);
        continue;
      }
      if (existing === undefined) {
        const thread = this.controller.createCommentThread(
          vscode.Uri.joinPath(folder, model.path),
          new vscode.Range(model.lines.start, 0, model.lines.end, 0),
          [],
        );
        thread.canReply = true;
        this.threads.set(comment.id, { thread, model, anchorState: "in-place" });
        render(thread, model, undefined);
      } else {
        existing.thread.range = new vscode.Range(model.lines.start, 0, model.lines.end, 0);
        render(existing.thread, model, existing.model);
        this.threads.set(comment.id, { thread: existing.thread, model, anchorState: "in-place" });
      }
    }
  }

  /** crit comment id and repo-relative path of a thread this manager created. */
  identify(thread: vscode.CommentThread): { id: string; path: string } | undefined {
    for (const [id, entry] of this.threads) {
      if (entry.thread === thread) return { id, path: entry.model.path };
    }
    return undefined;
  }

  threadOf(id: string): vscode.CommentThread | undefined {
    return this.threads.get(id)?.thread;
  }

  expand(id: string): boolean {
    const thread = this.threadOf(id);
    if (thread === undefined) return false;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    return true;
  }

  pathOf(id: string): string | undefined {
    return this.threads.get(id)?.model.path;
  }

  /** Current thread positions (after re-anchoring), 1-indexed. */
  summaries(): readonly ThreadSummary[] {
    return [...this.threads.values()].map(({ thread, model, anchorState }) => ({
      id: model.id,
      path: model.path,
      startLine: thread.range.start.line + 1,
      endLine: thread.range.end.line + 1,
      resolved: model.resolved,
      items: model.items.length,
      anchorState,
    }));
  }

  /** Moves this document's threads to where their anchor text now is. */
  reanchor(document: vscode.TextDocument): void {
    const lines = document.getText().split(/\r?\n/);
    for (const entry of this.threads.values()) {
      const { thread, model } = entry;
      if (thread.uri.toString() !== document.uri.toString()) continue;
      const location = locateAnchor(lines, model.anchor, model.lines);
      if (location.kind === "moved") {
        thread.range = new vscode.Range(location.lines.start, 0, location.lines.end, 0);
        entry.anchorState = "moved";
      } else if (location.kind === "missing") {
        entry.anchorState = "drifted";
      } else {
        thread.range = new vscode.Range(model.lines.start, 0, model.lines.end, 0);
        entry.anchorState = "in-place";
      }
      thread.label = labelWith(model.label, entry.anchorState);
    }
  }

  /** Re-anchors against every document of this folder that is already open. */
  reanchorOpenDocuments(): void {
    const uris = new Set([...this.threads.values()].map(({ thread }) => thread.uri.toString()));
    for (const document of vscode.workspace.textDocuments) {
      if (uris.has(document.uri.toString())) this.reanchor(document);
    }
  }

  clear(): void {
    for (const { thread } of this.threads.values()) thread.dispose();
    this.threads.clear();
  }

  dispose(): void {
    this.clear();
  }
}

function render(thread: vscode.CommentThread, model: ThreadModel, previous: ThreadModel | undefined): void {
  thread.comments = model.items.map((item) => toComment(item, thread));
  thread.label = model.label;
  thread.state = model.resolved ? vscode.CommentThreadState.Resolved : vscode.CommentThreadState.Unresolved;
  thread.contextValue = model.resolved ? "resolved" : "unresolved";
  if (previous === undefined || previous.resolved !== model.resolved) {
    thread.collapsibleState = model.resolved
      ? vscode.CommentThreadCollapsibleState.Collapsed
      : vscode.CommentThreadCollapsibleState.Expanded;
  }
}

function toComment(item: ThreadModel["items"][number], parent: vscode.CommentThread): CritComment {
  const created = item.createdAt === undefined ? undefined : new Date(item.createdAt);
  return {
    critId: item.id,
    parent,
    savedBody: item.body,
    body: new vscode.MarkdownString(item.body),
    mode: vscode.CommentMode.Preview,
    author: { name: item.author },
    contextValue: "editable",
    ...(created !== undefined && !Number.isNaN(created.getTime()) ? { timestamp: created } : {}),
  };
}

function labelWith(base: string, state: AnchorState): string {
  const suffix = state === "in-place" ? undefined : state;
  return [base, suffix].filter((part): part is string => part !== undefined && part !== "").join(" · ");
}

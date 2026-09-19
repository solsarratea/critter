import * as vscode from "vscode";
import type { ReviewDiff } from "../crit/reviewDiff";
import { type ThreadModel, threadModel } from "./threadModel";

export interface ThreadSummary {
  readonly id: string;
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly resolved: boolean;
  readonly items: number;
}

export class CommentThreads implements vscode.Disposable {
  private readonly threads = new Map<string, { thread: vscode.CommentThread; model: ThreadModel }>();

  constructor(private readonly controller: vscode.CommentController) {}

  apply(folder: vscode.Uri, diff: ReviewDiff): void {
    for (const id of diff.removed) {
      this.threads.get(id)?.thread.dispose();
      this.threads.delete(id);
    }
    for (const comment of [...diff.added, ...diff.updated]) {
      const model = threadModel(comment);
      const existing = this.threads.get(comment.id);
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
        this.threads.set(comment.id, { thread, model });
        render(thread, model, undefined);
      } else {
        existing.thread.range = new vscode.Range(model.lines.start, 0, model.lines.end, 0);
        render(existing.thread, model, existing.model);
        this.threads.set(comment.id, { thread: existing.thread, model });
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

  pathOf(id: string): string | undefined {
    return this.threads.get(id)?.model.path;
  }

  summaries(): readonly ThreadSummary[] {
    return [...this.threads.values()].map(({ model }) => ({
      id: model.id,
      path: model.path,
      startLine: model.lines.start + 1,
      endLine: model.lines.end + 1,
      resolved: model.resolved,
      items: model.items.length,
    }));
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
  thread.comments = model.items.map(toComment);
  thread.label = model.label;
  thread.state = model.resolved ? vscode.CommentThreadState.Resolved : vscode.CommentThreadState.Unresolved;
  if (previous === undefined || previous.resolved !== model.resolved) {
    thread.collapsibleState = model.resolved
      ? vscode.CommentThreadCollapsibleState.Collapsed
      : vscode.CommentThreadCollapsibleState.Expanded;
  }
}

function toComment(item: ThreadModel["items"][number]): vscode.Comment {
  const created = item.createdAt === undefined ? undefined : new Date(item.createdAt);
  return {
    body: new vscode.MarkdownString(item.body),
    mode: vscode.CommentMode.Preview,
    author: { name: item.author },
    ...(created !== undefined && !Number.isNaN(created.getTime()) ? { timestamp: created } : {}),
  };
}

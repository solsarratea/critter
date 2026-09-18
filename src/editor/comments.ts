import * as vscode from "vscode";
import type { ReviewFile } from "../crit/reviewFile";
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
  private readonly threads = new Map<string, vscode.CommentThread>();

  constructor(private readonly controller: vscode.CommentController) {}

  replace(folder: vscode.Uri, review: ReviewFile): readonly ThreadSummary[] {
    this.clear();
    const summaries: ThreadSummary[] = [];
    for (const comment of review.comments) {
      const model = threadModel(comment);
      if (model === undefined) continue;
      this.threads.set(model.id, createThread(this.controller, vscode.Uri.joinPath(folder, model.path), model));
      summaries.push({
        id: model.id,
        path: model.path,
        startLine: model.lines.start + 1,
        endLine: model.lines.end + 1,
        resolved: model.resolved,
        items: model.items.length,
      });
    }
    return summaries;
  }

  clear(): void {
    for (const thread of this.threads.values()) thread.dispose();
    this.threads.clear();
  }

  dispose(): void {
    this.clear();
  }
}

function createThread(controller: vscode.CommentController, uri: vscode.Uri, model: ThreadModel): vscode.CommentThread {
  const range = new vscode.Range(model.lines.start, 0, model.lines.end, 0);
  const thread = controller.createCommentThread(uri, range, model.items.map(toComment));
  thread.label = model.label;
  thread.canReply = false;
  thread.state = model.resolved ? vscode.CommentThreadState.Resolved : vscode.CommentThreadState.Unresolved;
  thread.collapsibleState = model.resolved
    ? vscode.CommentThreadCollapsibleState.Collapsed
    : vscode.CommentThreadCollapsibleState.Expanded;
  return thread;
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

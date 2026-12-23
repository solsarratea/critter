import * as vscode from "vscode";
import {
  type CritFailure,
  commentArgs,
  describeFailure,
  type Failed,
  type ParseResult,
  relativePath,
  runCrit,
} from "../crit/cli";
import { callDaemon } from "../crit/daemon";
import {
  type CommentLocation,
  critTimestamp,
  type DaemonRequest,
  daemonDeleteRequest,
  daemonEditRequest,
  daemonResolveRequest,
  deleteComment,
  editBody,
  locateComment,
  movePath,
  setResolved,
} from "../crit/reviewEdit";
import type { ReviewFile } from "../crit/reviewFile";
import type { ReviewStore } from "../crit/reviewStore";
import { rewriteReview } from "../crit/reviewWrite";
import type { CommentRenderer } from "../editor/comments/commentRenderer";
import type { WatchFailure } from "./critWorkspace";

export type AddCommentOutcome =
  | { readonly kind: "ok"; readonly path: string; readonly startLine: number; readonly endLine: number }
  | { readonly kind: "outside-workspace" }
  | CritFailure;

export type ReplyOutcome =
  | { readonly kind: "ok"; readonly id: string; readonly resolve: boolean }
  | { readonly kind: "unknown-thread" }
  | CritFailure;

export type CommentChangeOutcome =
  | { readonly kind: "ok"; readonly id: string }
  | { readonly kind: "unknown-comment" }
  | CritFailure;

export type Loaded = { readonly store: ReviewStore; readonly review: ReviewFile };

export interface WriterDeps {
  readonly folder: vscode.WorkspaceFolder;
  readonly threads: CommentRenderer;
  readonly critPath: () => string;
  readonly load: () => Promise<WatchFailure | Loaded>;
  /** The running crit session that owns `reviewFile`, if any; direct writes would race it. */
  readonly session: (reviewFile: string) => { readonly port: number } | undefined;
  readonly refresh: () => Promise<string | undefined>;
  readonly log: (text: string) => void;
}

type CommentChange = {
  readonly what: string;
  readonly daemon: (location: CommentLocation) => DaemonRequest;
  readonly file: (text: string) => ParseResult<string>;
};

function pendingKey(path: string, startLine: number, endLine: number): string {
  return `${path}:${startLine}-${endLine}`;
}

// shown only while crit comment runs
function pendingComment(body: string): vscode.Comment {
  return {
    body: new vscode.MarkdownString(body),
    mode: vscode.CommentMode.Preview,
    author: { name: "you" },
    label: "sending",
  };
}

// editor → crit: turns editor input into review changes and never renders a thread.
// Each write goes through `crit comment` where the CLI has the operation, else over a
// running session's API or an atomic rewrite of the file (DESIGN.md §6).
export class CommentWriter {
  private readonly pending = new Map<string, vscode.CommentThread>();
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: WriterDeps) {}

  async add(
    uri: vscode.Uri,
    range: vscode.Range,
    body: string,
    placeholder?: vscode.CommentThread,
  ): Promise<AddCommentOutcome> {
    const path = this.relativeTo(uri);
    if (path === undefined) {
      placeholder?.dispose();
      return { kind: "outside-workspace" };
    }
    const startLine = range.start.line + 1;
    const endLine = Math.max(startLine, range.end.line + 1);
    const key = pendingKey(path, startLine, endLine);
    if (placeholder) this.showPlaceholder(key, placeholder, body);

    const failure = await this.runComment(commentArgs({ body, path, startLine, endLine }), "comment");
    if (placeholder) this.clearPlaceholder(key, placeholder);
    return failure ?? { kind: "ok", path, startLine, endLine };
  }

  reply(thread: vscode.CommentThread, body: string, resolve: boolean): Promise<ReplyOutcome> {
    const target = this.deps.threads.identify(thread);
    if (target === undefined) return Promise.resolve({ kind: "unknown-thread" });
    return this.replyTo(target.id, target.path, body, resolve);
  }

  replyById(id: string, body: string, resolve: boolean): Promise<ReplyOutcome> {
    const path = this.deps.threads.pathOf(id);
    if (path === undefined) return Promise.resolve({ kind: "unknown-thread" });
    return this.replyTo(id, path, body, resolve);
  }

  edit(id: string, body: string): Promise<CommentChangeOutcome> {
    return this.change(id, {
      what: "edit",
      daemon: (location) => daemonEditRequest(location, body),
      file: (text) => editBody(text, id, body, critTimestamp()),
    });
  }

  delete(id: string): Promise<CommentChangeOutcome> {
    return this.change(id, {
      what: "delete",
      daemon: daemonDeleteRequest,
      file: (text) => deleteComment(text, id, critTimestamp()),
    });
  }

  setResolved(id: string, resolved: boolean): Promise<CommentChangeOutcome> {
    return this.change(id, {
      what: resolved ? "resolve" : "unresolve",
      daemon: (location) => daemonResolveRequest(location, resolved),
      file: (text) => setResolved(text, id, resolved, critTimestamp()),
    });
  }

  private enqueue<T>(write: () => Promise<T>): Promise<T> {
    const next = this.writes.then(write);
    this.writes = next.catch(() => undefined);
    return next;
  }

  movePath(from: string, to: string): Promise<{ readonly kind: "ok" | "live-session" | "no-review" } | Failed> {
    return this.enqueue(async () => {
      const loaded = await this.deps.load();
      if ("kind" in loaded) {
        return loaded.kind === "failed" ? loaded : { kind: "no-review" };
      }
      if (this.deps.session(loaded.store.reviewFile) !== undefined) return { kind: "live-session" };
      const outcome = await rewriteReview(loaded.store.reviewFile, (text) => movePath(text, from, to, critTimestamp()));
      if (outcome.kind === "failed") {
        this.deps.log(`crit move ${from} -> ${to} failed: ${outcome.message}`);
        return outcome;
      }
      await loaded.store.refresh();
      return { kind: "ok" };
    });
  }

  /** crit reported a comment at these lines: its placeholder, if any, has done its job. */
  settle(path: string, startLine: number, endLine: number): void {
    this.clearPlaceholder(pendingKey(path, startLine, endLine));
  }

  clear(): void {
    for (const key of [...this.pending.keys()]) this.clearPlaceholder(key);
  }

  private change(id: string, change: CommentChange): Promise<CommentChangeOutcome> {
    return this.enqueue(async () => {
      const loaded = await this.deps.load();
      if ("kind" in loaded) return loaded.kind === "no-review" ? { kind: "unknown-comment" } : loaded;
      const location = locateComment(loaded.review, id);
      if (location === undefined) return { kind: "unknown-comment" };
      const session = this.deps.session(loaded.store.reviewFile);
      const outcome: { readonly kind: "ok" } | Failed =
        session === undefined
          ? await rewriteReview(loaded.store.reviewFile, change.file)
          : await callDaemon(session, change.daemon(location));
      if (outcome.kind === "failed") {
        this.deps.log(`crit ${change.what} ${id} failed: ${outcome.message}`);
        return outcome;
      }
      await loaded.store.refresh();
      return { kind: "ok", id };
    });
  }

  private async replyTo(id: string, path: string, body: string, resolve: boolean): Promise<ReplyOutcome> {
    const thread = this.deps.threads.threadOf(id);
    const pending = pendingComment(body);
    if (thread) thread.comments = [...thread.comments, pending];
    const failure = await this.runComment(commentArgs({ body, path, replyTo: id, resolve }), "reply");
    if (thread?.comments.includes(pending)) thread.comments = thread.comments.filter((c) => c !== pending);
    return failure ?? { kind: "ok", id, resolve };
  }

  private runComment(args: readonly string[], what: string): Promise<CritFailure | undefined> {
    return this.enqueue(async () => {
      const run = await runCrit({ critPath: this.deps.critPath(), cwd: this.deps.folder.uri.fsPath, args });
      if (run.kind !== "ok") {
        this.deps.log(`crit ${what} failed: ${describeFailure(run)}`);
        return run;
      }
      const unread = await this.deps.refresh();
      if (unread !== undefined) {
        this.deps.log(`crit ${what} saved, but the review cannot be read: ${unread}`);
        void vscode.window.showWarningMessage(`Critter: crit saved the ${what}, but Critter cannot show it: ${unread}`);
      }
      return undefined;
    });
  }

  private relativeTo(uri: vscode.Uri): string | undefined {
    return uri.scheme === "file" ? relativePath(this.deps.folder.uri.fsPath, uri.fsPath) : undefined;
  }

  private showPlaceholder(key: string, thread: vscode.CommentThread, body: string): void {
    thread.comments = [pendingComment(body)];
    this.pending.get(key)?.dispose();
    this.pending.set(key, thread);
  }

  private clearPlaceholder(key: string, only?: vscode.CommentThread): void {
    const thread = this.pending.get(key);
    if (thread === undefined || (only !== undefined && thread !== only)) return;
    thread.dispose();
    this.pending.delete(key);
  }
}

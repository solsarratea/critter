import * as fs from "node:fs";
import * as nodePath from "node:path";
import * as vscode from "vscode";
import { agentFileDir, agentFilePath } from "../crit/agentFiles";
import { type AgentPrompt, agentPrompt, storyAuthorPrompt } from "../crit/agentPrompt";
import {
  type CritFailure,
  commentArgs,
  describeFailure,
  nodeExec,
  relativePath,
  runCrit,
  runStatus,
} from "../crit/cli";
import { callDaemon } from "../crit/daemon";
import { detectBase } from "../crit/gitRepo";
import type { Hunk } from "../crit/hunkIndex";
import { critTimestamp, daemonEditRequest, editBody, locateComment } from "../crit/reviewEdit";
import { formatComments, openCount, type ReviewFile } from "../crit/reviewFile";
import { ReviewStore } from "../crit/reviewStore";
import { rewriteReview } from "../crit/reviewWrite";
import { shellQuote } from "../crit/shell";
import { BaseQuickDiff, gitPath } from "../editor/baseDiff";
import { breadcrumb, type MementoLike } from "../editor/storyWalk";
import { ChangesTracker } from "./changesTracker";
import { StorySession, type StoryView } from "./storySession";

export type { WalkOutcome } from "./storySession";

import { CommentThreads, type ThreadSummary } from "../editor/comments";
import type { ReviewState } from "../editor/statusText";
import type { ResolvedStory } from "../editor/storyTreeModel";

export type WatchFailure = CritFailure | { readonly kind: "no-review"; readonly reviewFile: string | null };

export type LoadCommentsOutcome =
  | { readonly kind: "ok"; readonly reviewFile: string; readonly threads: readonly ThreadSummary[] }
  | WatchFailure;

export type DumpReviewOutcome =
  | { readonly kind: "ok"; readonly reviewFile: string; readonly review: ReviewFile }
  | WatchFailure;

export type AddCommentOutcome =
  | { readonly kind: "ok"; readonly path: string; readonly startLine: number; readonly endLine: number }
  | { readonly kind: "outside-workspace" }
  | CritFailure;

export type AuthorStoryOutcome =
  | { readonly kind: "ok"; readonly commandLine: string; readonly storyPath: string }
  | CritFailure;

export type AddressOutcome =
  | { readonly kind: "ok"; readonly commandLine: string; readonly ids: readonly string[] }
  | { readonly kind: "no-comments" }
  | { readonly kind: "unknown-thread" }
  | WatchFailure;

export type ReplyOutcome =
  | { readonly kind: "ok"; readonly id: string; readonly resolve: boolean }
  | { readonly kind: "unknown-thread" }
  | CritFailure;

export type EditOutcome =
  | { readonly kind: "ok"; readonly id: string; readonly via: "daemon" | "file" }
  | { readonly kind: "unknown-comment" }
  | CritFailure;

type Watch = { readonly store: ReviewStore; readonly subscriptions: readonly { dispose(): void }[] };

type Loaded = { readonly store: ReviewStore; readonly review: ReviewFile };

function pendingKey(path: string, startLine: number, endLine: number): string {
  return `${path}:${startLine}-${endLine}`;
}

// shown while crit comment runs; the store's next render replaces it
function pendingComment(body: string): vscode.Comment {
  return {
    body: new vscode.MarkdownString(body),
    mode: vscode.CommentMode.Preview,
    author: { name: "you" },
    label: "sending",
  };
}

export class CritWorkspace implements vscode.Disposable {
  private readonly threads: CommentThreads;
  private readonly quickDiff: BaseQuickDiff;
  private readonly pending = new Map<string, vscode.CommentThread>();
  private readonly stateEmitter = new vscode.EventEmitter<ReviewState>();
  readonly onDidChangeState = this.stateEmitter.event;
  private readonly session: StorySession;
  readonly story: StoryView;
  private readonly changeTracker: ChangesTracker;
  readonly onDidChangeChanges: vscode.Event<readonly Hunk[] | undefined>;
  private sessions: readonly { readonly reviewFile: string; readonly port: number }[] = [];
  private watch: Watch | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly folder: vscode.WorkspaceFolder,
    private readonly output: vscode.OutputChannel,
    controller: vscode.CommentController,
    memento: MementoLike,
  ) {
    this.threads = new CommentThreads(controller);
    this.quickDiff = new BaseQuickDiff(folder, (uri) => this.relativeTo(uri));
    this.session = new StorySession(folder, memento, (text) => this.log(text));
    this.story = this.session;
    this.changeTracker = new ChangesTracker(folder.uri.fsPath);
    this.onDidChangeChanges = this.changeTracker.onDidChange;
    this.session.onDidChange((story) => {
      if (story !== undefined && this.authoring) {
        this.authoring = false;
        this.authoredEmitter.fire(story);
      }
    });
  }

  private get agentCommand(): string {
    return vscode.workspace.getConfiguration("crit", this.folder).get<string>("agentCommand", "").trim() || "claude -p";
  }

  get baseRef(): string | undefined {
    return this.quickDiff.baseRef;
  }

  private detectedBase: string | undefined;

  private async refreshDetectedBase(): Promise<void> {
    const preferredBranch = vscode.workspace.getConfiguration("crit", this.folder).get<string>("baseBranch", "");
    this.detectedBase = await detectBase({
      exec: nodeExec,
      gitPath: gitPath(),
      cwd: this.folder.uri.fsPath,
      preferredBranch,
    });
  }

  private applyBase(reviewBase: string | undefined): void {
    this.quickDiff.setBase(reviewBase !== undefined && reviewBase !== "" ? reviewBase : this.detectedBase);
    void this.refreshChanges();
  }

  get changes(): readonly Hunk[] | undefined {
    return this.changeTracker.current;
  }

  /** Recomputes the branch diff against the current base. */
  refreshChanges(): Promise<void> {
    return this.changeTracker.refresh(this.quickDiff.baseRef);
  }

  originalUri(uri: vscode.Uri): vscode.Uri | undefined {
    return this.quickDiff.originalUri(uri);
  }

  get critPath(): string {
    return vscode.workspace.getConfiguration("crit", this.folder).get<string>("path", "crit");
  }

  summaries(): readonly ThreadSummary[] {
    return this.threads.summaries();
  }

  get review(): ReviewFile | undefined {
    return this.watch?.store.review;
  }

  reanchor(document: vscode.TextDocument): void {
    if (this.relativeTo(document.uri) !== undefined) this.threads.reanchor(document);
  }

  expandThread(id: string): boolean {
    const thread = this.threads.threadOf(id);
    if (thread === undefined) return false;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    return true;
  }

  state(): ReviewState {
    const review = this.watch?.store.review;
    if (review === undefined) return { kind: "no-review" };
    const open = openCount(review);
    const stop = this.session.currentStop();
    return {
      kind: "review",
      round: review.reviewRound,
      open,
      resolved: review.comments.length - open,
      ...(stop === undefined ? {} : { story: breadcrumb(stop) }),
    };
  }

  // serialised: activation and a command can ask at the same time
  ensureWatch(): Promise<WatchFailure | ReviewStore> {
    const run = this.queue.then(() => this.resolveWatch());
    this.queue = run.catch(() => undefined);
    return run;
  }

  async loadComments(): Promise<LoadCommentsOutcome> {
    const loaded = await this.loadReview();
    if ("kind" in loaded) return loaded;
    return { kind: "ok", reviewFile: loaded.store.reviewFile, threads: this.threads.summaries() };
  }

  async dumpReview(): Promise<DumpReviewOutcome> {
    const loaded = await this.loadReview();
    if ("kind" in loaded) {
      if (loaded.kind === "no-review") this.log(`crit review in ${this.folder.name}: no review file yet.`);
      return loaded;
    }
    const { store, review } = loaded;
    this.log(
      `crit review in ${this.folder.name}: ${store.reviewFile} (branch ${review.branch || "(none)"}, round ${review.reviewRound})\n${formatComments(review)}`,
    );
    return { kind: "ok", reviewFile: store.reviewFile, review };
  }

  async addComment(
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

    const args = commentArgs({ body, path, startLine, endLine });
    const run = await runCrit({ critPath: this.critPath, cwd: this.folder.uri.fsPath, args });
    if (run.kind !== "ok") {
      this.clearPlaceholder(key);
      this.log(`crit comment failed: ${describeFailure(run)}`);
      return run;
    }
    const store = await this.ensureWatch();
    if (!("kind" in store)) await store.refresh();
    return { kind: "ok", path, startLine, endLine };
  }

  private readonly authoredEmitter = new vscode.EventEmitter<ResolvedStory>();
  readonly onDidAuthorStory = this.authoredEmitter.event;
  private authoring = false;

  async authorStoryCommand(): Promise<AuthorStoryOutcome> {
    const cwd = this.folder.uri.fsPath;
    const dir = agentFileDir(cwd, "story", ["guide.md", "prep.txt", "story.json"]);
    const guide = await runCrit({ critPath: this.critPath, cwd, args: ["story", "--guide"] });
    if (guide.kind !== "ok") return guide;
    fs.writeFileSync(nodePath.join(dir, "guide.md"), guide.stdout);
    const prepPath = agentFilePath("story", "prep.txt");
    const prep = await runCrit({ critPath: this.critPath, cwd, args: ["story", "--prep", prepPath] });
    if (prep.kind !== "ok") return prep;
    if (!fs.existsSync(nodePath.join(dir, "prep.txt"))) {
      return { kind: "failed", message: "crit story --prep wrote no prep file (no diff to review?)" };
    }
    const prompt = storyAuthorPrompt({
      guidePath: agentFilePath("story", "guide.md"),
      prepPath,
      storyPath: agentFilePath("story", "story.json"),
    });
    this.authoring = true;
    return {
      kind: "ok",
      commandLine: `${this.agentCommand} ${shellQuote(prompt)}`,
      storyPath: nodePath.join(dir, "story.json"),
    };
  }

  async addressCommand(onlyId?: string): Promise<AddressOutcome> {
    const loaded = await this.loadReview();
    if ("kind" in loaded) return loaded.kind === "no-review" ? { kind: "no-comments" } : loaded;
    const config = vscode.workspace.getConfiguration("crit", this.folder);
    const built: AgentPrompt = agentPrompt(loaded.review.comments, {
      agentName: config.get<string>("agentName", "Claude Code"),
      ...(onlyId === undefined ? {} : { onlyId }),
    });
    if (built.kind === "no-comments") return built;
    return { kind: "ok", commandLine: `${this.agentCommand} ${shellQuote(built.prompt)}`, ids: built.ids };
  }

  commentIdOf(thread: vscode.CommentThread): string | undefined {
    return this.threads.identify(thread)?.id;
  }

  reply(thread: vscode.CommentThread, body: string, resolve: boolean): Promise<ReplyOutcome> {
    const target = this.threads.identify(thread);
    if (target === undefined) return Promise.resolve({ kind: "unknown-thread" });
    return this.replyTo(target.id, target.path, body, resolve);
  }

  replyById(id: string, body: string, resolve: boolean): Promise<ReplyOutcome> {
    const path = this.threads.pathOf(id);
    if (path === undefined) return Promise.resolve({ kind: "unknown-thread" });
    return this.replyTo(id, path, body, resolve);
  }

  // no CLI for edits: a live session takes it over its API, else the file is rewritten (DESIGN.md §6)
  async editComment(id: string, body: string): Promise<EditOutcome> {
    const loaded = await this.loadReview();
    if ("kind" in loaded) return loaded.kind === "no-review" ? { kind: "unknown-comment" } : loaded;
    const location = locateComment(loaded.review, id);
    if (location === undefined) return { kind: "unknown-comment" };
    const session = this.sessions.find((s) => s.reviewFile === loaded.store.reviewFile);
    const outcome =
      session === undefined
        ? await rewriteReview(loaded.store.reviewFile, (text) => editBody(text, id, body, critTimestamp()))
        : await callDaemon(session, daemonEditRequest(location, body));
    if (outcome.kind === "failed") {
      this.log(`crit edit ${id} failed: ${outcome.message}`);
      return outcome;
    }
    await loaded.store.refresh();
    return { kind: "ok", id, via: session === undefined ? "file" : "daemon" };
  }

  dispose(): void {
    this.stopWatch();
    this.threads.dispose();
    this.quickDiff.dispose();
    this.stateEmitter.dispose();
    this.session.dispose();
    this.authoredEmitter.dispose();
    this.changeTracker.dispose();
  }

  private async replyTo(id: string, path: string, body: string, resolve: boolean): Promise<ReplyOutcome> {
    const thread = this.threads.threadOf(id);
    const pending = pendingComment(body);
    if (thread) thread.comments = [...thread.comments, pending];
    const args = commentArgs({ body, path, replyTo: id, resolve });
    const run = await runCrit({ critPath: this.critPath, cwd: this.folder.uri.fsPath, args });
    if (run.kind !== "ok") {
      if (thread) thread.comments = thread.comments.filter((c) => c !== pending);
      this.log(`crit reply failed: ${describeFailure(run)}`);
      return run;
    }
    const store = await this.ensureWatch();
    if (!("kind" in store)) await store.refresh(); // the refresh re-renders the thread with crit's reply
    return { kind: "ok", id, resolve };
  }

  private relativeTo(uri: vscode.Uri): string | undefined {
    return uri.scheme === "file" ? relativePath(this.folder.uri.fsPath, uri.fsPath) : undefined;
  }

  private async loadReview(): Promise<WatchFailure | Loaded> {
    const store = await this.ensureWatch();
    if ("kind" in store) return store;
    await store.refresh();
    const review = store.review;
    if (review === undefined) return { kind: "no-review", reviewFile: store.reviewFile };
    return { store, review };
  }

  private showPlaceholder(key: string, thread: vscode.CommentThread, body: string): void {
    thread.comments = [
      {
        body: new vscode.MarkdownString(body),
        mode: vscode.CommentMode.Preview,
        author: { name: "you" },
        label: "sending",
      },
    ];
    this.pending.set(key, thread);
  }

  private clearPlaceholder(key: string): void {
    this.pending.get(key)?.dispose();
    this.pending.delete(key);
  }

  private async resolveWatch(): Promise<WatchFailure | ReviewStore> {
    await this.refreshDetectedBase();
    const status = await runStatus({ critPath: this.critPath, cwd: this.folder.uri.fsPath });
    if (status.kind !== "ok") {
      this.sessions = [];
      this.stateEmitter.fire({ kind: "unavailable", reason: describeFailure(status) });
      return status;
    }
    this.sessions = status.status.daemon.running ? status.status.sessions : [];
    const reviewFile = status.status.reviewFile;
    if (reviewFile === null) {
      this.log(`crit review in ${this.folder.name}: ${status.status.note ?? "ambiguous review session"}`);
      this.stateEmitter.fire({ kind: "no-review" });
      return { kind: "no-review", reviewFile };
    }
    if (this.watch?.store.reviewFile === reviewFile) {
      this.applyBase(this.watch.store.review?.baseRef);
      return this.watch.store;
    }
    this.stopWatch();
    const store = new ReviewStore(reviewFile);
    const subscriptions = [
      store.onDidChange((change) => {
        this.applyBase(change.review?.baseRef);
        this.threads.apply(this.folder.uri, change.diff);
        this.threads.reanchorOpenDocuments();
        for (const added of change.diff.added) {
          if (added.path !== undefined) this.clearPlaceholder(pendingKey(added.path, added.startLine, added.endLine));
        }
        this.stateEmitter.fire(this.state());
        void this.session.refresh(change.review, reviewFile, this.detectedBase);
      }),
      store.onError((error) => this.log(`crit: cannot read ${reviewFile}: ${error.message}`)),
    ];
    this.watch = { store, subscriptions };
    await store.start();
    this.applyBase(store.review?.baseRef);
    this.log(`crit: watching ${reviewFile}`);
    this.stateEmitter.fire(this.state());
    void this.session.refresh(store.review, reviewFile, this.detectedBase);
    return store;
  }

  private stopWatch(): void {
    for (const subscription of this.watch?.subscriptions ?? []) subscription.dispose();
    this.watch?.store.dispose();
    this.watch = undefined;
    this.quickDiff.setBase(this.detectedBase);
    this.threads.clear();
    for (const key of [...this.pending.keys()]) this.clearPlaceholder(key);
  }

  private log(text: string): void {
    this.output.appendLine(text);
  }
}

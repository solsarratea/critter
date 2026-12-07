import * as fs from "node:fs";
import * as nodePath from "node:path";
import * as vscode from "vscode";
import { agentFileDir, agentFilePath, writeAgentFile } from "../crit/agentFiles";
import { type AgentPrompt, agentPrompt, storyAuthorPrompt } from "../crit/agentPrompt";
import { background } from "../crit/background";
import { type CritFailure, describeFailure, nodeExec, relativePath, runCrit, runStatus } from "../crit/cli";
import {
  chooseDiffBase,
  createInitialCommit,
  type DetectedBase,
  detectBase,
  hasNoCommits,
  headLogPath,
  headSha,
  type InitialCommitOutcome,
  parseReviewScope,
  type ReviewScope,
  renamedPaths,
} from "../crit/gitRepo";
import type { Hunk } from "../crit/hunkIndex";
import { formatComments, openCount, type ReviewFile } from "../crit/reviewFile";
import { ReviewStore } from "../crit/reviewStore";
import { BaseDiff, gitPath } from "../editor/changes/baseDiff";
import { CommentRenderer, type ThreadSummary, type ThreadsView } from "../editor/comments/commentRenderer";
import type { ReviewState } from "../editor/statusText";
import type { ResolvedStory } from "../editor/story/resolvedStory";
import type { MementoLike } from "../editor/story/storyMemento";
import { breadcrumb, storyFingerprint } from "../editor/story/storyWalk";
import { CommentWriter, type Loaded } from "./commentWriter";
import { StorySession, type StoryView } from "./storySession";

export type { WalkDirection } from "../editor/walk";
export type { AddCommentOutcome, CommentChangeOutcome, ReplyOutcome } from "./commentWriter";
export type { WalkBy, WalkOutcome } from "./storySession";

export type WatchFailure = CritFailure | { readonly kind: "no-review"; readonly reviewFile: string | null };

export type LoadCommentsOutcome =
  | { readonly kind: "ok"; readonly reviewFile: string; readonly threads: readonly ThreadSummary[] }
  | WatchFailure;

export type DumpReviewOutcome =
  | { readonly kind: "ok"; readonly reviewFile: string; readonly review: ReviewFile }
  | WatchFailure;

export type AuthorStoryOutcome =
  | { readonly kind: "ok"; readonly agentCommand: string; readonly prompt: string; readonly storyPath: string }
  | CritFailure;

export type AddressOutcome =
  | {
      readonly kind: "ok";
      readonly agentCommand: string;
      readonly prompt: string;
      readonly ids: readonly string[];
      readonly round: number;
    }
  | { readonly kind: "no-comments" }
  | { readonly kind: "awaiting-reviewer"; readonly ids: readonly string[] }
  | { readonly kind: "unknown-thread" }
  | WatchFailure;

const HEAD_MOVED_DEBOUNCE_MS = 300;

type ReviewContent = {
  readonly reviewFile: string | undefined;
  readonly comments: number;
  readonly story: boolean;
};

type Watch = { readonly store: ReviewStore; readonly subscriptions: readonly { dispose(): void }[] };

/** One folder's crit state: the watched review, its gutter threads, story, changes and sessions. */
export class CritWorkspace implements vscode.Disposable {
  readonly threads: ThreadsView;
  readonly comments: CommentWriter;
  readonly story: StoryView;
  readonly onDidChangeChanges: vscode.Event<readonly Hunk[] | undefined>;
  private readonly allThreads: CommentRenderer;
  private readonly base: BaseDiff;
  private readonly stateEmitter = new vscode.EventEmitter<ReviewState>();
  readonly onDidChangeState = this.stateEmitter.event;
  private readonly session: StorySession;
  private readonly authoredEmitter = new vscode.EventEmitter<ResolvedStory>();
  readonly onDidAuthorStory = this.authoredEmitter.event;
  private authoringFrom: string | undefined;
  private detectedBase: DetectedBase | undefined;
  private disposed = false;
  private headWatch: vscode.Disposable | undefined;
  private headMoved: ReturnType<typeof setTimeout> | undefined;
  private beforeMove: ReviewContent | undefined;
  private lastHead: string | undefined;
  private readonly handedOff = new Map<string, number>();
  private handOffs = 0;
  private sessions: readonly { readonly reviewFile: string; readonly port: number }[] = [];
  private watch: Watch | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly renameWatch: vscode.Disposable;

  constructor(
    readonly folder: vscode.WorkspaceFolder,
    private readonly output: vscode.OutputChannel,
    controller: vscode.CommentController,
    memento: MementoLike,
    chapterLink: (chapterId: string) => string,
  ) {
    this.allThreads = new CommentRenderer(controller);
    this.threads = this.allThreads;
    this.base = new BaseDiff(folder, (uri) => this.relativeTo(uri));
    this.onDidChangeChanges = this.base.onDidChange;
    this.session = new StorySession(folder, memento, (text) => this.log(text), chapterLink);
    this.story = this.session;
    this.comments = new CommentWriter({
      folder,
      threads: this.allThreads,
      critPath: () => this.critPath,
      load: () => this.loadReview(),
      session: (reviewFile) => this.liveSession(reviewFile),
      refresh: async () => {
        const store = await this.ensureWatch();
        if ("kind" in store) {
          return store.kind === "no-review" ? "crit reports no single review for this folder" : describeFailure(store);
        }
        await store.refresh();
        return undefined;
      },
      log: (text) => this.log(text),
    });
    this.session.onDidChange((story) => {
      if (this.authoringFrom === undefined || story === undefined || storyFingerprint(story) === this.authoringFrom)
        return;
      this.authoringFrom = undefined;
      this.authoredEmitter.fire(story);
    });
    this.renameWatch = vscode.workspace.onDidRenameFiles((event) =>
      background(
        this.followEditorRenames(event.files),
        (text) => this.log(text),
        "crit: cannot move the comments of a renamed file",
      ),
    );
    background(this.watchHead(), (text) => this.log(text), "crit: cannot watch HEAD");
  }

  get critPath(): string {
    return vscode.workspace.getConfiguration("crit", this.folder).get<string>("path", "crit");
  }

  get reviewScope(): ReviewScope {
    return parseReviewScope(vscode.workspace.getConfiguration("crit", this.folder).get<string>("reviewScope"));
  }

  private get agentCommand(): string {
    return vscode.workspace.getConfiguration("crit", this.folder).get<string>("agentCommand", "").trim() || "claude";
  }

  get baseRef(): string | undefined {
    return this.base.baseRef;
  }

  get changes(): readonly Hunk[] | undefined {
    return this.base.hunks;
  }

  get review(): ReviewFile | undefined {
    return this.watch?.store.review;
  }

  /** Recomputes the branch diff against the current base. */
  refreshChanges(): Promise<void> {
    return this.base.refresh();
  }

  async refreshBase(): Promise<void> {
    await this.refreshDetectedBase();
    if (this.disposed) return;
    this.applyBase(this.watch?.store.review?.baseRef);
  }

  hasNoCommits(): Promise<boolean> {
    return hasNoCommits(nodeExec, gitPath(), this.folder.uri.fsPath);
  }

  async createInitialCommit(): Promise<InitialCommitOutcome> {
    const outcome = await createInitialCommit(nodeExec, gitPath(), this.folder.uri.fsPath);
    if (outcome.kind !== "ok" || this.disposed) return outcome;
    this.log(`crit: created the empty initial commit ${outcome.sha.slice(0, 7)} in ${this.folder.name}`);
    this.lastHead = outcome.sha;
    this.headWatch?.dispose();
    await this.watchHead();
    await this.ensureWatch();
    await this.refreshBase();
    return outcome;
  }

  originalUri(uri: vscode.Uri): vscode.Uri | undefined {
    return this.base.originalUri(uri);
  }

  reanchor(document: vscode.TextDocument): void {
    if (this.relativeTo(document.uri) !== undefined) this.allThreads.reanchor(document);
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

  async authorStoryCommand(): Promise<AuthorStoryOutcome> {
    const cwd = this.folder.uri.fsPath;
    let dir: string;
    try {
      dir = agentFileDir(cwd, "story", ["guide.md", "prep.txt", "story.json"]);
    } catch (error: unknown) {
      return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
    const guide = await runCrit({ critPath: this.critPath, cwd, args: ["story", "--guide"] });
    if (guide.kind !== "ok") return guide;
    writeAgentFile(dir, "guide.md", guide.stdout);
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
    const stale = this.session.resolved;
    if (this.review?.story !== undefined) {
      const cleared = await runCrit({ critPath: this.critPath, cwd, args: ["story", "--clear"] });
      if (cleared.kind !== "ok") return cleared;
      this.log("crit: cleared the existing story before authoring a new one");
    }
    this.authoringFrom = stale === undefined ? "" : storyFingerprint(stale);
    return {
      kind: "ok",
      agentCommand: this.agentCommand,
      prompt,
      storyPath: nodePath.join(dir, "story.json"),
    };
  }

  async addressCommand(onlyId?: string, continuing = true): Promise<AddressOutcome> {
    let loaded = await this.loadReview();
    if (!("kind" in loaded)) {
      await this.settleMissingFiles(loaded.review);
      loaded = await this.loadReview();
    }
    if ("kind" in loaded) return loaded.kind === "no-review" ? { kind: "no-comments" } : loaded;
    const { comments } = loaded.review;
    if (!continuing) this.handedOff.clear();
    for (const id of [...this.handedOff.keys()]) if (!comments.some((c) => c.id === id)) this.handedOff.delete(id);
    if (this.handedOff.size === 0) this.handOffs = 0;
    const config = vscode.workspace.getConfiguration("crit", this.folder);
    const built: AgentPrompt = agentPrompt(comments, {
      agentName: config.get<string>("agentName", "Claude Code"),
      ...(onlyId === undefined ? {} : { onlyId }),
      earlier: this.handedOff,
      round: this.handOffs + 1,
    });
    if (built.kind !== "ok") return built;
    this.handOffs++;
    for (const c of comments) if (built.ids.includes(c.id)) this.handedOff.set(c.id, c.replies.length);
    return { kind: "ok", agentCommand: this.agentCommand, prompt: built.prompt, ids: built.ids, round: this.handOffs };
  }

  dispose(): void {
    this.disposed = true;
    this.renameWatch.dispose();
    clearTimeout(this.headMoved);
    this.headWatch?.dispose();
    this.stopWatch();
    this.allThreads.dispose();
    this.base.dispose();
    this.stateEmitter.dispose();
    this.session.dispose();
    this.authoredEmitter.dispose();
  }

  private liveSession(reviewFile: string): { readonly port: number } | undefined {
    return this.sessions.find((s) => s.reviewFile === reviewFile);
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
    this.base.setBase(chooseDiffBase(this.reviewScope, reviewBase, this.detectedBase));
  }

  /** A commit, checkout or reset moves the base or the diff against it: detect again. */
  private async watchHead(): Promise<void> {
    const cwd = this.folder.uri.fsPath;
    const logPath = await headLogPath(nodeExec, gitPath(), cwd);
    if (logPath === undefined || this.disposed) return;
    this.lastHead = await headSha(nodeExec, gitPath(), cwd);
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(nodePath.dirname(logPath)), nodePath.basename(logPath)),
    );
    const moved = (): void => {
      // taken at the first event: a comment added during the wait is not from before the move
      this.beforeMove ??= this.reviewContent();
      const before = this.beforeMove;
      clearTimeout(this.headMoved);
      this.headMoved = setTimeout(() => {
        this.beforeMove = undefined;
        background(this.headMovedTo(before), (text) => this.log(text), "crit: refresh after HEAD moved failed");
      }, HEAD_MOVED_DEBOUNCE_MS);
    };
    watcher.onDidChange(moved);
    watcher.onDidCreate(moved);
    this.headWatch = watcher;
  }

  private reviewContent(): ReviewContent {
    return {
      reviewFile: this.watch?.store.reviewFile,
      comments: this.watch?.store.review?.comments.length ?? 0,
      story: this.session.resolved !== undefined,
    };
  }

  private async headMovedTo(before: ReviewContent): Promise<void> {
    await this.ensureWatch();
    if (this.disposed) return;
    const head = await headSha(nodeExec, gitPath(), this.folder.uri.fsPath);
    if (head === undefined || head === this.lastHead) return;
    const previous = this.lastHead;
    this.lastHead = head;
    if (this.reviewScope !== "uncommitted") return;
    if (before.reviewFile === undefined || before.reviewFile !== this.watch?.store.reviewFile) return;
    const moved = `${previous?.slice(0, 7) ?? "(none)"} -> ${head.slice(0, 7)}`;
    if (before.story) await this.clearAfterCommit(["story", "--clear"], "story", moved);
    if (before.comments > 0) await this.clearAfterCommit(["comment", "--clear"], "comments", moved);
  }

  private async clearAfterCommit(args: readonly string[], what: string, moved: string): Promise<void> {
    const cleared = await runCrit({ critPath: this.critPath, cwd: this.folder.uri.fsPath, args });
    if (cleared.kind !== "ok") {
      this.log(`crit: could not clear the ${what} after HEAD moved ${moved}: ${describeFailure(cleared)}`);
      return;
    }
    this.log(`crit: cleared the ${what} after HEAD moved ${moved}`);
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
        this.allThreads.apply(this.folder.uri, change.diff);
        this.allThreads.reanchorOpenDocuments();
        for (const added of change.diff.added) {
          if (added.path !== undefined) this.comments.settle(added.path, added.startLine, added.endLine);
        }
        this.stateEmitter.fire(this.state());
        this.refreshStory(change.review, reviewFile);
      }),
      store.onError((error) => this.log(`crit: cannot read ${reviewFile}: ${error.message}`)),
    ];
    this.watch = { store, subscriptions };
    await store.start();
    this.applyBase(store.review?.baseRef);
    this.log(`crit: watching ${reviewFile}`);
    this.stateEmitter.fire(this.state());
    this.refreshStory(store.review, reviewFile);
    return store;
  }

  private async settleMissingFiles(review: ReviewFile): Promise<void> {
    const root = this.folder.uri.fsPath;
    const exists = (path: string): boolean => fs.existsSync(nodePath.join(root, path));
    const open = review.comments.filter((c) => !c.resolved);
    const missing = new Set(open.flatMap((c) => (c.path === undefined || exists(c.path) ? [] : [c.path])));
    if (missing.size === 0) return;
    const base = this.baseRef;
    const renames = base === undefined ? [] : await renamedPaths(nodeExec, gitPath(), root, base);
    for (const path of missing) {
      const to = renames.find((rename) => rename.from === path)?.to;
      if (to !== undefined && exists(to)) {
        await this.moveComments(path, to);
        continue;
      }
      let resolved = true;
      for (const comment of open.filter((c) => c.path === path)) {
        resolved = (await this.comments.setResolved(comment.id, true)).kind === "ok" && resolved;
      }
      if (resolved) this.tell(`resolved the open comments on the deleted file ${path}`);
    }
  }

  private async moveComments(from: string, to: string): Promise<void> {
    const outcome = await this.comments.movePath(from, to);
    if (outcome.kind === "ok") this.tell(`moved the comments of ${from} to ${to}`);
    else if (outcome.kind === "live-session")
      this.log(`crit: ${from} is now ${to}; a crit session runs, so its comments stay on the old path`);
  }

  private async followEditorRenames(
    files: readonly { readonly oldUri: vscode.Uri; readonly newUri: vscode.Uri }[],
  ): Promise<void> {
    const commented = new Set((this.review?.comments ?? []).flatMap((c) => (c.path === undefined ? [] : [c.path])));
    for (const { oldUri, newUri } of files) {
      const from = this.relativeTo(oldUri);
      const to = this.relativeTo(newUri);
      if (from === undefined || to === undefined) continue;
      for (const path of commented) {
        if (path === from) await this.moveComments(path, to);
        // a renamed folder: each commented file in it keeps its place below the new name
        else if (path.startsWith(`${from}/`)) await this.moveComments(path, `${to}${path.slice(from.length)}`);
      }
    }
  }

  private tell(text: string): void {
    this.log(`crit: ${text}`);
    void vscode.window.showInformationMessage(`Critter: ${text}`);
  }

  private refreshStory(review: ReviewFile | undefined, reviewFile: string): void {
    background(
      this.session.refresh(review, reviewFile, this.detectedBase?.ref),
      (text) => this.log(text),
      "crit story: refresh failed",
    );
  }

  private stopWatch(): void {
    for (const subscription of this.watch?.subscriptions ?? []) subscription.dispose();
    this.watch?.store.dispose();
    this.watch = undefined;
    this.handedOff.clear();
    this.handOffs = 0;
    this.applyBase(undefined);
    this.allThreads.clear();
    this.comments.clear();
  }

  private log(text: string): void {
    this.output.appendLine(text);
  }
}

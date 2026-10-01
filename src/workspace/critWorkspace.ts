import * as fs from "node:fs";
import * as nodePath from "node:path";
import * as vscode from "vscode";
import { agentFileDir, agentFilePath } from "../crit/agentFiles";
import { type AgentPrompt, agentPrompt, storyAuthorPrompt } from "../crit/agentPrompt";
import {
  type CritFailure,
  describeFailure,
  type HeldSession,
  holdQuietSession,
  nodeExec,
  relativePath,
  runCrit,
  runStatus,
} from "../crit/cli";
import { callDaemon } from "../crit/daemon";
import { type DetectedBase, detectBase, headLogPath } from "../crit/gitRepo";
import type { Hunk } from "../crit/hunkIndex";
import { daemonFinishRequest, parseFinish } from "../crit/reviewEdit";
import { formatComments, openCount, type ReviewFile } from "../crit/reviewFile";
import { ReviewStore } from "../crit/reviewStore";
import { BaseDiff, gitPath } from "../editor/baseDiff";
import { CommentRenderer, type ThreadSummary, type ThreadsView } from "../editor/commentRenderer";
import { breadcrumb, type MementoLike } from "../editor/storyWalk";
import type { ReviewState } from "../editor/ui/statusText";
import type { ResolvedStory } from "../editor/ui/storyTreeModel";
import { CommentWriter, type Loaded } from "./commentWriter";
import { StorySession, type StoryView } from "./storySession";

export type { AddCommentOutcome, CommentChangeOutcome, ReplyOutcome } from "./commentWriter";
export type { WalkOutcome } from "./storySession";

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
  | { readonly kind: "ok"; readonly agentCommand: string; readonly prompt: string; readonly ids: readonly string[] }
  | { readonly kind: "no-comments" }
  | { readonly kind: "unknown-thread" }
  | WatchFailure;

export type FinishOutcome =
  | { readonly kind: "ok"; readonly approved: boolean }
  | { readonly kind: "no-session" }
  | CritFailure;

// The daemon needs a moment to take the ingested story in; stopped earlier it would
// write its own, story-less state back over the review file.
const QUIET_SESSION_RELEASE_MS = 5_000;

const HEAD_MOVED_DEBOUNCE_MS = 300;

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
  private authoring = false;
  private quietSession: HeldSession | undefined;
  private quietRelease: ReturnType<typeof setTimeout> | undefined;
  private detectedBase: DetectedBase | undefined;
  private disposed = false;
  private headWatch: vscode.Disposable | undefined;
  private headMoved: ReturnType<typeof setTimeout> | undefined;
  private sessions: readonly { readonly reviewFile: string; readonly port: number }[] = [];
  private waitingSinceRound: number | undefined;
  private watch: Watch | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly folder: vscode.WorkspaceFolder,
    private readonly output: vscode.OutputChannel,
    controller: vscode.CommentController,
    memento: MementoLike,
  ) {
    this.allThreads = new CommentRenderer(controller);
    this.threads = this.allThreads;
    this.base = new BaseDiff(folder, (uri) => this.relativeTo(uri));
    this.onDidChangeChanges = this.base.onDidChange;
    this.session = new StorySession(folder, memento, (text) => this.log(text));
    this.story = this.session;
    this.comments = new CommentWriter({
      folder,
      threads: this.allThreads,
      critPath: () => this.critPath,
      load: () => this.loadReview(),
      session: (reviewFile) => this.liveSession(reviewFile),
      refresh: async () => {
        const store = await this.ensureWatch();
        if (!("kind" in store)) await store.refresh();
      },
      log: (text) => this.log(text),
    });
    this.session.onDidChange((story) => {
      if (story !== undefined && this.authoring) {
        this.authoring = false;
        this.quietRelease = setTimeout(() => this.releaseQuietSession(), QUIET_SESSION_RELEASE_MS);
        this.authoredEmitter.fire(story);
      }
    });
    void this.watchHead();
  }

  get critPath(): string {
    return vscode.workspace.getConfiguration("crit", this.folder).get<string>("path", "crit");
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
      ...(this.waitingSinceRound === review.reviewRound ? { waiting: true } : {}),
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
    await this.holdQuietSession();
    this.authoring = true;
    return {
      kind: "ok",
      agentCommand: this.agentCommand,
      prompt,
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
    return { kind: "ok", agentCommand: this.agentCommand, prompt: built.prompt, ids: built.ids };
  }

  /** Finishing is a session action: the daemon computes approval and unblocks the agent's `crit`. */
  async finishReview(): Promise<FinishOutcome> {
    const loaded = await this.loadReview();
    if ("kind" in loaded) return loaded.kind === "no-review" ? { kind: "no-session" } : loaded;
    const session = this.liveSession(loaded.store.reviewFile);
    if (session === undefined) return { kind: "no-session" };
    const answer = await callDaemon(session, daemonFinishRequest());
    if (answer.kind === "failed") {
      this.log(`crit finish failed: ${answer.message}`);
      return answer;
    }
    const approved = parseFinish(answer.body);
    if (approved === undefined) return { kind: "failed", message: "crit finish answered without an approval" };
    this.waitingSinceRound = approved ? undefined : loaded.review.reviewRound;
    await loaded.store.refresh();
    this.stateEmitter.fire(this.state());
    return { kind: "ok", approved };
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.headMoved);
    this.headWatch?.dispose();
    this.releaseQuietSession();
    this.stopWatch();
    this.allThreads.dispose();
    this.base.dispose();
    this.stateEmitter.dispose();
    this.session.dispose();
    this.authoredEmitter.dispose();
  }

  /** Keeps the agent's story ingest from opening crit's browser UI. */
  private async holdQuietSession(): Promise<void> {
    clearTimeout(this.quietRelease);
    if (this.quietSession !== undefined && !this.quietSession.exited) return;
    this.quietSession = await holdQuietSession({ critPath: this.critPath, cwd: this.folder.uri.fsPath });
  }

  private releaseQuietSession(): void {
    clearTimeout(this.quietRelease);
    this.quietSession?.stop();
    this.quietSession = undefined;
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

  // On the default branch the base is HEAD and follows each commit; the review file keeps
  // the HEAD it was created at, which would leave committed changes listed.
  private applyBase(reviewBase: string | undefined): void {
    const detected = this.detectedBase;
    const fromReview = reviewBase !== undefined && reviewBase !== "" && detected?.tracksHead !== true;
    this.base.setBase(fromReview ? reviewBase : detected?.ref);
  }

  /** A commit, checkout or reset moves the base or the diff against it: detect again. */
  private async watchHead(): Promise<void> {
    const logPath = await headLogPath(nodeExec, gitPath(), this.folder.uri.fsPath);
    if (logPath === undefined || this.disposed) return;
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(nodePath.dirname(logPath)), nodePath.basename(logPath)),
    );
    const moved = (): void => {
      clearTimeout(this.headMoved);
      this.headMoved = setTimeout(() => void this.ensureWatch(), HEAD_MOVED_DEBOUNCE_MS);
    };
    watcher.onDidChange(moved);
    watcher.onDidCreate(moved);
    this.headWatch = watcher;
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
        void this.session.refresh(change.review, reviewFile, this.detectedBase?.ref);
      }),
      store.onError((error) => this.log(`crit: cannot read ${reviewFile}: ${error.message}`)),
    ];
    this.watch = { store, subscriptions };
    await store.start();
    this.applyBase(store.review?.baseRef);
    this.log(`crit: watching ${reviewFile}`);
    this.stateEmitter.fire(this.state());
    void this.session.refresh(store.review, reviewFile, this.detectedBase?.ref);
    return store;
  }

  private stopWatch(): void {
    for (const subscription of this.watch?.subscriptions ?? []) subscription.dispose();
    this.watch?.store.dispose();
    this.watch = undefined;
    this.base.setBase(this.detectedBase?.ref);
    this.allThreads.clear();
    this.comments.clear();
  }

  private log(text: string): void {
    this.output.appendLine(text);
  }
}

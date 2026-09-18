import * as vscode from "vscode";
import { runStatus, type StatusOutcome } from "./crit/cli";
import { formatComments, type ReviewFile } from "./crit/reviewFile";
import { ReviewStore } from "./crit/reviewStore";
import { CommentThreads, type ThreadSummary } from "./editor/comments";

export const INSTALL_URL = "https://github.com/tomasz-tomczyk/crit#quickstart";

export type ShowStatusOutcome = StatusOutcome | ContextFailure;

export type DumpReviewOutcome =
  | { readonly kind: "ok"; readonly reviewFile: string; readonly review: ReviewFile }
  | { readonly kind: "no-review"; readonly reviewFile: string | null }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "missing-binary"; readonly critPath: string }
  | ContextFailure;

export type LoadCommentsOutcome =
  | { readonly kind: "ok"; readonly reviewFile: string; readonly threads: readonly ThreadSummary[] }
  | Exclude<DumpReviewOutcome, { kind: "ok" }>;

/** Exported extension API (`vscode.extensions.getExtension(id).exports`). */
export interface CritApi {
  threads(): readonly ThreadSummary[];
}

type ContextFailure = { readonly kind: "no-folder" } | { readonly kind: "untrusted" };

type Context =
  | { readonly kind: "ok"; readonly folder: vscode.WorkspaceFolder; readonly critPath: string }
  | ContextFailure;

type WatchFailure = Exclude<DumpReviewOutcome, { kind: "ok" }>;

type Watch = {
  readonly folder: vscode.WorkspaceFolder;
  readonly store: ReviewStore;
  readonly subscriptions: readonly { dispose(): void }[];
};

export function activate(context: vscode.ExtensionContext): CritApi {
  const output = vscode.window.createOutputChannel("Crit");
  const controller = vscode.comments.createCommentController("crit", "Crit");
  const threads = new CommentThreads(controller);
  let missingBinaryNotified = false;
  let watch: Watch | undefined;
  let pending: Promise<WatchFailure | Watch> | undefined;

  const noteMissingBinary = (outcome: { readonly kind: string; readonly critPath?: string }): void => {
    if (outcome.kind === "missing-binary" && outcome.critPath !== undefined && !missingBinaryNotified) {
      missingBinaryNotified = true;
      void notifyMissingBinary(outcome.critPath);
    }
  };

  const stopWatch = (): void => {
    for (const subscription of watch?.subscriptions ?? []) subscription.dispose();
    watch?.store.dispose();
    watch = undefined;
    threads.clear();
  };

  /** Points the store at the current branch's review file (re-resolved each call). */
  /** Serialised: activation and a command can ask for the watch at the same time. */
  const ensureWatch = (notify: boolean): Promise<WatchFailure | Watch> => {
    const run = (pending ?? Promise.resolve()).then(() => resolveWatch(notify));
    pending = run.finally(() => {
      if (pending === run) pending = undefined;
    });
    return run;
  };

  const resolveWatch = async (notify: boolean): Promise<WatchFailure | Watch> => {
    const ctx = resolveContext(output, notify);
    if (ctx.kind !== "ok") return ctx;
    const status = await runStatus({ critPath: ctx.critPath, cwd: ctx.folder.uri.fsPath });
    if (status.kind !== "ok") {
      report(output, formatStatus(ctx.folder.name, ctx.critPath, status));
      return status;
    }
    const reviewFile = status.status.reviewFile;
    if (reviewFile === null) {
      report(output, `crit review in ${ctx.folder.name}: ${status.status.note ?? "ambiguous review session"}`);
      return { kind: "no-review", reviewFile };
    }
    if (watch?.store.reviewFile === reviewFile && watch.folder.uri.toString() === ctx.folder.uri.toString())
      return watch;
    stopWatch();
    const store = new ReviewStore(reviewFile);
    const subscriptions = [
      store.onDidChange((change) => threads.apply(ctx.folder.uri, change.diff)),
      store.onError((error) => report(output, `crit: cannot read ${reviewFile}: ${error.message}`)),
    ];
    watch = { folder: ctx.folder, store, subscriptions };
    await store.start();
    report(output, `crit: watching ${reviewFile}`);
    return watch;
  };

  const loadComments = async (): Promise<LoadCommentsOutcome> => {
    const result = await ensureWatch(true);
    if ("kind" in result) return result;
    await result.store.refresh();
    if (result.store.review === undefined) return { kind: "no-review", reviewFile: result.store.reviewFile };
    return { kind: "ok", reviewFile: result.store.reviewFile, threads: threads.summaries() };
  };

  const dumpReview = async (): Promise<DumpReviewOutcome> => {
    const result = await ensureWatch(true);
    if ("kind" in result) return result;
    await result.store.refresh();
    const review = result.store.review;
    if (review === undefined) {
      report(output, `crit review in ${result.folder.name}: no review file yet.`);
      return { kind: "no-review", reviewFile: result.store.reviewFile };
    }
    report(
      output,
      `crit review in ${result.folder.name}: ${result.store.reviewFile} (branch ${review.branch || "(none)"}, round ${review.reviewRound})\n${formatComments(review)}`,
    );
    return { kind: "ok", reviewFile: result.store.reviewFile, review };
  };

  context.subscriptions.push(
    output,
    threads,
    controller,
    { dispose: stopWatch },
    vscode.workspace.onDidGrantWorkspaceTrust(() => void ensureWatch(false)),
    vscode.commands.registerCommand("crit.loadComments", async (): Promise<LoadCommentsOutcome> => {
      output.show(true);
      const outcome = await loadComments();
      noteMissingBinary(outcome);
      return outcome;
    }),
    vscode.commands.registerCommand("crit.showStatus", async (): Promise<ShowStatusOutcome> => {
      output.show(true);
      const outcome = await showStatus(output);
      noteMissingBinary(outcome);
      return outcome;
    }),
    vscode.commands.registerCommand("crit.dumpReview", async (): Promise<DumpReviewOutcome> => {
      output.show(true);
      const outcome = await dumpReview();
      noteMissingBinary(outcome);
      return outcome;
    }),
  );

  void ensureWatch(false).then((result) => {
    if ("kind" in result) noteMissingBinary(result);
  });

  return { threads: () => threads.summaries() };
}

function resolveContext(output: vscode.OutputChannel, notify: boolean): Context {
  const folder = targetFolder();
  if (!folder) {
    if (notify) report(output, "crit: open a local folder first (no file-scheme workspace folder).");
    return { kind: "no-folder" };
  }
  if (!vscode.workspace.isTrusted) {
    // crit runs repo-controlled config and hooks.
    if (notify) {
      report(output, `crit: workspace "${folder.name}" is not trusted; not running crit.`);
      void notifyUntrusted(folder.name);
    }
    return { kind: "untrusted" };
  }
  const critPath = vscode.workspace.getConfiguration("crit").get<string>("path", "crit");
  return { kind: "ok", folder, critPath };
}

async function showStatus(output: vscode.OutputChannel): Promise<ShowStatusOutcome> {
  const ctx = resolveContext(output, true);
  if (ctx.kind !== "ok") return ctx;
  const outcome = await runStatus({ critPath: ctx.critPath, cwd: ctx.folder.uri.fsPath });
  report(output, formatStatus(ctx.folder.name, ctx.critPath, outcome));
  return outcome;
}

function report(output: vscode.OutputChannel, text: string): void {
  output.appendLine(text);
}

function targetFolder(): vscode.WorkspaceFolder | undefined {
  const active = vscode.window.activeTextEditor?.document.uri;
  const fromEditor = active ? vscode.workspace.getWorkspaceFolder(active) : undefined;
  const folder = fromEditor ?? vscode.workspace.workspaceFolders?.[0];
  return folder && folder.uri.scheme === "file" ? folder : undefined;
}

function formatStatus(folderName: string, critPath: string, outcome: StatusOutcome): string {
  const head = `[${new Date().toISOString()}] crit status in ${folderName}`;
  switch (outcome.kind) {
    case "missing-binary":
      return `${head}: crit binary not found at "${critPath}". Install crit (${INSTALL_URL}) or set crit.path.`;
    case "failed":
      return `${head}: ${outcome.message}`;
    case "ok": {
      const s = outcome.status;
      const lines = [
        head,
        `  vcs:          ${s.vcs || "(none)"}`,
        `  branch:       ${s.branch || "(none)"}`,
        `  review file:  ${s.reviewFile ?? "(ambiguous)"}${s.reviewFileExists ? "" : " (not created yet)"}`,
        `  round:        ${s.round ?? "-"}`,
        `  comments:     ${s.comments ? `${s.comments.unresolved} open, ${s.comments.resolved} resolved` : "-"}`,
        `  daemon:       ${s.daemon.running ? `running (pid ${s.daemon.pid}, port ${s.daemon.port})` : "not running"}`,
        `  sessions:     ${s.sessions.length}`,
      ];
      if (s.note) lines.push(`  note:         ${s.note}`);
      return lines.join("\n");
    }
  }
}

async function notifyMissingBinary(critPath: string): Promise<void> {
  const openSettings = "Set crit.path";
  const install = "Install crit";
  const choice = await vscode.window.showWarningMessage(
    `Crit: the crit binary was not found at "${critPath}".`,
    openSettings,
    install,
  );
  if (choice === openSettings) {
    await vscode.commands.executeCommand("workbench.action.openSettings", "crit.path");
  } else if (choice === install) {
    await vscode.env.openExternal(vscode.Uri.parse(INSTALL_URL));
  }
}

async function notifyUntrusted(folderName: string): Promise<void> {
  const manage = "Manage Workspace Trust";
  const choice = await vscode.window.showWarningMessage(
    `Crit: "${folderName}" is open in Restricted Mode. Trust the folder to let Crit run the crit binary in it.`,
    manage,
  );
  if (choice === manage) {
    await vscode.commands.executeCommand("workbench.trust.manage");
  }
}

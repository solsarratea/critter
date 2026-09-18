import * as vscode from "vscode";
import { runStatus, type StatusOutcome } from "./crit/cli";
import { formatComments, parseReview, type ReviewFile } from "./crit/reviewFile";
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

type ContextFailure = { readonly kind: "no-folder" } | { readonly kind: "untrusted" };

type LoadedReview = {
  readonly kind: "ok";
  readonly folder: vscode.WorkspaceFolder;
  readonly reviewFile: string;
  readonly review: ReviewFile;
};

type Context =
  | { readonly kind: "ok"; readonly folder: vscode.WorkspaceFolder; readonly critPath: string }
  | ContextFailure;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("Crit");
  const controller = vscode.comments.createCommentController("crit", "Crit");
  const threads = new CommentThreads(controller);
  let missingBinaryNotified = false;

  const noteMissingBinary = (outcome: ShowStatusOutcome | DumpReviewOutcome | LoadCommentsOutcome): void => {
    if (outcome.kind === "missing-binary" && !missingBinaryNotified) {
      missingBinaryNotified = true;
      void notifyMissingBinary(outcome.critPath);
    }
  };

  context.subscriptions.push(
    output,
    threads,
    controller,
    vscode.commands.registerCommand("crit.loadComments", async (): Promise<LoadCommentsOutcome> => {
      const loaded = await loadReview(output);
      noteMissingBinary(loaded);
      if (loaded.kind !== "ok") return loaded;
      const summaries = threads.replace(loaded.folder.uri, loaded.review);
      report(
        output,
        `crit comments in ${loaded.folder.name}: ${summaries.length} gutter thread(s) from ${loaded.reviewFile}`,
      );
      return { kind: "ok", reviewFile: loaded.reviewFile, threads: summaries };
    }),
    vscode.commands.registerCommand("crit.showStatus", async (): Promise<ShowStatusOutcome> => {
      const outcome = await showStatus(output);
      noteMissingBinary(outcome);
      return outcome;
    }),
    vscode.commands.registerCommand("crit.dumpReview", async (): Promise<DumpReviewOutcome> => {
      const outcome = await dumpReview(output);
      noteMissingBinary(outcome);
      return outcome;
    }),
  );
}

function resolveContext(output: vscode.OutputChannel): Context {
  const folder = targetFolder();
  if (!folder) {
    report(output, "crit: open a local folder first (no file-scheme workspace folder).");
    return { kind: "no-folder" };
  }
  if (!vscode.workspace.isTrusted) {
    // crit runs repo-controlled config and hooks.
    report(output, `crit: workspace "${folder.name}" is not trusted; not running crit.`);
    void notifyUntrusted(folder.name);
    return { kind: "untrusted" };
  }
  const critPath = vscode.workspace.getConfiguration("crit").get<string>("path", "crit");
  return { kind: "ok", folder, critPath };
}

async function showStatus(output: vscode.OutputChannel): Promise<ShowStatusOutcome> {
  const ctx = resolveContext(output);
  if (ctx.kind !== "ok") return ctx;
  const outcome = await runStatus({ critPath: ctx.critPath, cwd: ctx.folder.uri.fsPath });
  report(output, formatStatus(ctx.folder.name, ctx.critPath, outcome));
  return outcome;
}

async function loadReview(
  output: vscode.OutputChannel,
): Promise<LoadedReview | Exclude<DumpReviewOutcome, { kind: "ok" }>> {
  const ctx = resolveContext(output);
  if (ctx.kind !== "ok") return ctx;
  const status = await runStatus({ critPath: ctx.critPath, cwd: ctx.folder.uri.fsPath });
  if (status.kind !== "ok") {
    report(output, formatStatus(ctx.folder.name, ctx.critPath, status));
    return status;
  }
  const reviewFile = status.status.reviewFile;
  if (reviewFile === null || !status.status.reviewFileExists) {
    report(
      output,
      `crit review in ${ctx.folder.name}: no review file yet${status.status.note ? ` (${status.status.note})` : ""}.`,
    );
    return { kind: "no-review", reviewFile };
  }
  let text: string;
  try {
    text = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.file(reviewFile)));
  } catch (error: unknown) {
    const message = `cannot read ${reviewFile}: ${error instanceof Error ? error.message : String(error)}`;
    report(output, `crit review in ${ctx.folder.name}: ${message}`);
    return { kind: "failed", message };
  }
  const parsed = parseReview(text);
  if (!parsed.ok) {
    report(output, `crit review in ${ctx.folder.name}: ${parsed.reason}`);
    return { kind: "failed", message: parsed.reason };
  }
  return { kind: "ok", folder: ctx.folder, reviewFile, review: parsed.value };
}

async function dumpReview(output: vscode.OutputChannel): Promise<DumpReviewOutcome> {
  const loaded = await loadReview(output);
  if (loaded.kind !== "ok") return loaded;
  report(
    output,
    `crit review in ${loaded.folder.name}: ${loaded.reviewFile} (branch ${loaded.review.branch || "(none)"}, round ${loaded.review.reviewRound})\n${formatComments(loaded.review)}`,
  );
  return { kind: "ok", reviewFile: loaded.reviewFile, review: loaded.review };
}

function report(output: vscode.OutputChannel, text: string): void {
  output.appendLine(text);
  output.show(true);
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

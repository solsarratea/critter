import * as vscode from "vscode";
import { type CritFailure, runStatus, type StatusOutcome } from "./crit/cli";
import type { ThreadSummary } from "./editor/comments";
import { CritStatusBar } from "./editor/statusBar";
import { type AddCommentOutcome, CritWorkspace, type ReplyOutcome } from "./workspace/critWorkspace";

export const INSTALL_URL = "https://github.com/tomasz-tomczyk/crit#quickstart";

export type ShowStatusOutcome = StatusOutcome | ContextFailure;

/** Exported extension API (`vscode.extensions.getExtension(id).exports`). */
export interface CritApi {
  threads(): readonly ThreadSummary[];
  addComment(uri: vscode.Uri, range: vscode.Range, body: string): Promise<AddCommentOutcome | ContextFailure>;
  reply(commentId: string, body: string, resolve: boolean): Promise<ReplyOutcome | ContextFailure>;
  /** Current status bar text, e.g. "$(comment-discussion) Crit · round 1 · 2 open". */
  statusBarText(): string;
}

type ContextFailure = { readonly kind: "no-folder" } | { readonly kind: "untrusted" };

export function activate(context: vscode.ExtensionContext): CritApi {
  const output = vscode.window.createOutputChannel("Crit");
  const controller = vscode.comments.createCommentController("crit", "Crit");
  const workspaces = new Map<string, CritWorkspace>();
  const statusBar = new CritStatusBar("crit.menu");
  let missingBinaryNotified = false;

  /** Renders `ws` only if it is the workspace of the active editor (or the first folder). */
  const renderIfCurrent = (ws: CritWorkspace | ContextFailure): void => {
    const active = current(false);
    if (!(active instanceof CritWorkspace)) statusBar.hide();
    else if (active === ws) statusBar.show(ws.state(), ws.folder.name);
  };
  const refreshStatusBar = (): void => renderIfCurrent(current(false));

  const workspaceFor = (folder: vscode.WorkspaceFolder): CritWorkspace => {
    const key = folder.uri.toString();
    let ws = workspaces.get(key);
    if (ws === undefined) {
      const created = new CritWorkspace(folder, output, controller);
      workspaces.set(key, created);
      created.onDidChangeState(() => renderIfCurrent(created));
      // Every folder watches its own review from the moment it is first seen.
      void created.ensureWatch().then((result) => {
        if ("kind" in result) noteMissingBinary(result);
      });
      ws = created;
    }
    return ws;
  };

  const current = (notify: boolean, uri?: vscode.Uri): CritWorkspace | ContextFailure => {
    const folder = targetFolder(uri);
    if (!folder) {
      if (notify) output.appendLine("crit: open a local folder first (no file-scheme workspace folder).");
      return { kind: "no-folder" };
    }
    if (!vscode.workspace.isTrusted) {
      // crit runs repo-controlled config and hooks.
      if (notify) {
        output.appendLine(`crit: workspace "${folder.name}" is not trusted; not running crit.`);
        void notifyUntrusted(folder.name);
      }
      return { kind: "untrusted" };
    }
    return workspaceFor(folder);
  };

  const noteMissingBinary = (outcome: CritFailure | { readonly kind: string }): void => {
    if (outcome.kind === "missing-binary" && "critPath" in outcome && !missingBinaryNotified) {
      missingBinaryNotified = true;
      void notifyMissingBinary(outcome.critPath);
    }
  };

  /** Commands that need a trusted folder: show the channel, resolve, run, note a missing binary. */
  const registerWorkspaceCommand = <T extends { readonly kind: string }>(
    id: string,
    run: (ws: CritWorkspace) => Promise<T>,
  ): vscode.Disposable =>
    vscode.commands.registerCommand(id, async (): Promise<T | ContextFailure> => {
      output.show(true);
      const ws = current(true);
      if (!(ws instanceof CritWorkspace)) return ws;
      const outcome = await run(ws);
      noteMissingBinary(outcome);
      return outcome;
    });

  /** Resolves the workspace for `uri`, runs `fn`, notes a missing binary, surfaces a failure. */
  const withWorkspace = async <T extends { readonly kind: string }>(
    uri: vscode.Uri | undefined,
    fn: (ws: CritWorkspace) => Promise<T>,
    onContextFailure?: () => void,
  ): Promise<T | ContextFailure> => {
    const ws = current(true, uri);
    if (!(ws instanceof CritWorkspace)) {
      onContextFailure?.();
      return ws;
    }
    const outcome = await fn(ws);
    noteMissingBinary(outcome);
    if (outcome.kind === "failed" && "message" in outcome) {
      void vscode.window.showErrorMessage(`Crit: ${String(outcome.message)}`);
    }
    return outcome;
  };

  controller.commentingRangeProvider = {
    provideCommentingRanges(document: vscode.TextDocument): vscode.Range[] {
      if (document.uri.scheme !== "file" || !vscode.workspace.isTrusted) return [];
      if (vscode.workspace.getWorkspaceFolder(document.uri) === undefined) return [];
      return [new vscode.Range(0, 0, Math.max(0, document.lineCount - 1), 0)];
    },
  };

  const menu = async (): Promise<void> => {
    const run = (command: string) => (): Thenable<unknown> => vscode.commands.executeCommand(command);
    const picked = await vscode.window.showQuickPick(
      [
        { label: "$(refresh) Refresh comments", run: run("crit.loadComments") },
        { label: "$(info) Show status", run: run("crit.showStatus") },
        { label: "$(list-unordered) Dump review", run: run("crit.dumpReview") },
        { label: "$(output) Open Crit output", run: (): void => output.show(true) },
      ],
      { placeHolder: "Crit" },
    );
    await picked?.run();
  };

  context.subscriptions.push(
    output,
    controller,
    statusBar,
    vscode.commands.registerCommand("crit.menu", menu),
    vscode.window.onDidChangeActiveTextEditor(refreshStatusBar),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshStatusBar),
    {
      dispose: () => {
        for (const ws of workspaces.values()) ws.dispose();
      },
    },
    vscode.workspace.onDidGrantWorkspaceTrust(refreshStatusBar),
    vscode.commands.registerCommand("crit.createComment", (input: vscode.CommentReply): Promise<unknown> => {
      const { thread, text } = input;
      return withWorkspace(
        thread.uri,
        (ws) => ws.addComment(thread.uri, thread.range, text, thread),
        () => thread.dispose(),
      );
    }),
    vscode.commands.registerCommand("crit.reply", (input: vscode.CommentReply): Promise<unknown> => {
      return withWorkspace(input.thread.uri, (ws) => ws.reply(input.thread, input.text, false));
    }),
    vscode.commands.registerCommand("crit.replyResolve", (input: vscode.CommentReply): Promise<unknown> => {
      return withWorkspace(input.thread.uri, (ws) => ws.reply(input.thread, input.text, true));
    }),
    registerWorkspaceCommand("crit.loadComments", (ws) => ws.loadComments()),
    registerWorkspaceCommand("crit.showStatus", async (ws): Promise<StatusOutcome> => {
      const outcome = await runStatus({ critPath: ws.critPath, cwd: ws.folder.uri.fsPath });
      output.appendLine(formatStatus(ws.folder.name, ws.critPath, outcome));
      return outcome;
    }),
    registerWorkspaceCommand("crit.dumpReview", (ws) => ws.dumpReview()),
  );

  refreshStatusBar();

  return {
    statusBarText: () => statusBar.text,
    threads: () => [...workspaces.values()].flatMap((ws) => ws.summaries()),
    addComment: (uri, range, body) => withWorkspace(uri, (ws) => ws.addComment(uri, range, body)),
    reply: (commentId, body, resolve) => withWorkspace(undefined, (ws) => ws.replyById(commentId, body, resolve)),
  };
}

function targetFolder(uri?: vscode.Uri): vscode.WorkspaceFolder | undefined {
  const active = uri ?? vscode.window.activeTextEditor?.document.uri;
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

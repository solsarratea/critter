import * as vscode from "vscode";
import { background } from "../crit/background";
import { isFailed, isMissingBinary, type Outcome } from "../crit/cli";
import type { InitialCommitOutcome } from "../crit/gitRepo";
import type { MementoLike } from "../editor/story/storyMemento";
import { CritWorkspace } from "./critWorkspace";

export const INSTALL_URL = "https://github.com/tomasz-tomczyk/crit#quickstart";

export type ContextFailure = { readonly kind: "no-folder" } | { readonly kind: "untrusted" };

export class WorkspaceRegistry implements vscode.Disposable {
  private readonly workspaces = new Map<string, CritWorkspace>();
  private readonly created = new vscode.EventEmitter<CritWorkspace>();
  readonly onDidCreate = this.created.event;
  private missingBinaryNotified = false;

  constructor(
    private readonly output: vscode.OutputChannel,
    private readonly controller: vscode.CommentController,
    private readonly memento: MementoLike,
    private readonly chapterLink: (folder: vscode.Uri, chapterId: string) => string,
  ) {}

  all(): readonly CritWorkspace[] {
    return [...this.workspaces.values()];
  }

  get(folder: vscode.Uri): CritWorkspace | undefined {
    return this.workspaces.get(folder.toString());
  }

  /** The workspace for `uri` (or the active editor) when it exists and is trusted; silent otherwise. */
  active(uri?: vscode.Uri): CritWorkspace | undefined {
    const ws = this.current(false, uri);
    return ws instanceof CritWorkspace ? ws : undefined;
  }

  current(notify: boolean, uri?: vscode.Uri): CritWorkspace | ContextFailure {
    const folder = targetFolder(uri);
    if (!folder) {
      if (notify) this.output.appendLine("crit: open a local folder first (no file-scheme workspace folder).");
      return { kind: "no-folder" };
    }
    // crit runs repo-controlled config and hooks
    if (!vscode.workspace.isTrusted) {
      if (notify) {
        this.output.appendLine(`crit: workspace "${folder.name}" is not trusted; not running crit.`);
        void notifyUntrusted(folder.name);
      }
      return { kind: "untrusted" };
    }
    return this.workspaceFor(folder);
  }

  noteMissingBinary(outcome: Outcome): void {
    if (isMissingBinary(outcome) && !this.missingBinaryNotified) {
      this.missingBinaryNotified = true;
      void notifyMissingBinary(outcome.critPath);
    }
  }

  async withWorkspace<T extends Outcome>(
    uri: vscode.Uri | undefined,
    fn: (ws: CritWorkspace) => Promise<T>,
    onContextFailure?: () => void,
  ): Promise<T | ContextFailure> {
    const ws = this.current(true, uri);
    if (!(ws instanceof CritWorkspace)) {
      onContextFailure?.();
      return ws;
    }
    const outcome = await fn(ws);
    this.noteMissingBinary(outcome);
    if (isFailed(outcome)) void vscode.window.showErrorMessage(`Critter: ${outcome.message}`);
    return outcome;
  }

  registerWorkspaceCommand<T extends Outcome>(id: string, run: (ws: CritWorkspace) => Promise<T>): vscode.Disposable {
    return vscode.commands.registerCommand(id, async (): Promise<T | ContextFailure> => {
      this.output.show(true);
      const ws = this.current(true);
      if (!(ws instanceof CritWorkspace)) return ws;
      const outcome = await run(ws);
      this.noteMissingBinary(outcome);
      return outcome;
    });
  }

  dispose(): void {
    for (const ws of this.workspaces.values()) ws.dispose();
    this.workspaces.clear();
    this.created.dispose();
  }

  private workspaceFor(folder: vscode.WorkspaceFolder): CritWorkspace {
    const key = folder.uri.toString();
    let ws = this.workspaces.get(key);
    if (ws === undefined) {
      ws = new CritWorkspace(folder, this.output, this.controller, this.memento, (chapterId) =>
        this.chapterLink(folder.uri, chapterId),
      );
      const created = ws;
      this.workspaces.set(key, created);
      this.created.fire(created);
      background(
        created.ensureWatch().then(async (result) => {
          if ("kind" in result) this.noteMissingBinary(result);
          if (await created.hasNoCommits()) await offerInitialCommit(created);
        }),
        (text) => this.output.appendLine(text),
        `crit: watching ${folder.name} failed`,
      );
    }
    return ws;
  }
}

function targetFolder(uri?: vscode.Uri): vscode.WorkspaceFolder | undefined {
  const active = uri ?? vscode.window.activeTextEditor?.document.uri;
  const fromEditor = active ? vscode.workspace.getWorkspaceFolder(active) : undefined;
  const folder = fromEditor ?? vscode.workspace.workspaceFolders?.[0];
  return folder && folder.uri.scheme === "file" ? folder : undefined;
}

/** Makes the empty initial commit and tells the user what happened. */
export async function createInitialCommit(ws: CritWorkspace): Promise<InitialCommitOutcome> {
  const outcome = await ws.createInitialCommit();
  if (outcome.kind === "ok") {
    void vscode.window.showInformationMessage(
      `Critter: created the empty initial commit ${outcome.sha.slice(0, 7)} in "${ws.folder.name}". Your files stay uncommitted and now show as changes.`,
    );
  } else if (outcome.kind === "has-commits") {
    void vscode.window.showInformationMessage(`Critter: "${ws.folder.name}" already has commits.`);
  } else {
    void vscode.window.showErrorMessage(`Critter: cannot create the initial commit: ${outcome.message}`);
  }
  return outcome;
}

async function offerInitialCommit(ws: CritWorkspace): Promise<void> {
  const create = "Create Empty Commit";
  const choice = await vscode.window.showInformationMessage(
    `Critter: "${ws.folder.name}" has no commits, so Critter has no base to show changes against. Create an empty initial commit? Your files stay uncommitted.`,
    create,
    "Not Now",
  );
  if (choice === create) await createInitialCommit(ws);
}

async function notifyMissingBinary(critPath: string): Promise<void> {
  const openSettings = "Set crit.path";
  const install = "Install crit";
  const choice = await vscode.window.showWarningMessage(
    `Critter: the crit binary was not found at "${critPath}".`,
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
    `Critter: "${folderName}" is open in Restricted Mode. Trust the folder to let Critter run the crit binary in it.`,
    manage,
  );
  if (choice === manage) {
    await vscode.commands.executeCommand("workbench.trust.manage");
  }
}

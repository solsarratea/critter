import * as vscode from "vscode";
import { runStatus, type StatusOutcome } from "./crit/cli";

export const INSTALL_URL = "https://github.com/tomasz-tomczyk/crit#quickstart";

/** Result of `Crit: Show Status`. Also the command's return value, so other
 *  extensions and automation can act on it without scraping the output channel. */
export type ShowStatusOutcome = StatusOutcome | { readonly kind: "no-folder" } | { readonly kind: "untrusted" };

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("Crit");
  let missingBinaryNotified = false;

  context.subscriptions.push(
    output,
    vscode.commands.registerCommand("crit.showStatus", async (): Promise<ShowStatusOutcome> => {
      const outcome = await showStatus(output);
      if (outcome.kind === "missing-binary" && !missingBinaryNotified) {
        missingBinaryNotified = true;
        void notifyMissingBinary(outcome.critPath);
      }
      return outcome;
    }),
  );
}

async function showStatus(output: vscode.OutputChannel): Promise<ShowStatusOutcome> {
  const folder = targetFolder();
  if (!folder) {
    output.appendLine("crit status: open a local folder first (no file-scheme workspace folder).");
    output.show(true);
    return { kind: "no-folder" };
  }
  if (!vscode.workspace.isTrusted) {
    // crit reads .crit.config.json and hooks from the repo; do not run it for a workspace
    // the user has not trusted.
    output.appendLine(`crit status: workspace "${folder.name}" is not trusted; not running crit.`);
    output.show(true);
    void notifyUntrusted(folder.name);
    return { kind: "untrusted" };
  }
  const critPath = vscode.workspace.getConfiguration("crit").get<string>("path", "crit");
  const outcome = await runStatus({ critPath, cwd: folder.uri.fsPath });
  output.appendLine(formatOutcome(folder.name, critPath, outcome));
  output.show(true);
  return outcome;
}

function targetFolder(): vscode.WorkspaceFolder | undefined {
  const active = vscode.window.activeTextEditor?.document.uri;
  const fromEditor = active ? vscode.workspace.getWorkspaceFolder(active) : undefined;
  const folder = fromEditor ?? vscode.workspace.workspaceFolders?.[0];
  return folder && folder.uri.scheme === "file" ? folder : undefined;
}

function formatOutcome(folderName: string, critPath: string, outcome: StatusOutcome): string {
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

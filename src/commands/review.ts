import * as vscode from "vscode";
import { describeFailure, runStatus, type StatusOutcome } from "../crit/cli";
import { createInitialCommit, INSTALL_URL } from "../workspace/registry";
import type { CommandDeps } from "./deps";

/** The review as a whole: status, dump, the status bar menu. */
export function reviewCommands({ registry, output }: CommandDeps): { disposables: vscode.Disposable[] } {
  const menu = async (): Promise<void> => {
    const run = (command: string) => (): Thenable<unknown> => vscode.commands.executeCommand(command);
    const picked = await vscode.window.showQuickPick(
      [
        { label: "$(hubot) Address comments with agent", run: run("crit.addressComments") },
        { label: "$(diff) Open diff against review base", run: run("crit.openDiff") },
        { label: "$(refresh) Refresh comments", run: run("crit.loadComments") },
        { label: "$(info) Show status", run: run("crit.showStatus") },
        { label: "$(list-unordered) Dump review", run: run("crit.dumpReview") },
        { label: "$(book) Open story", run: run("crit.openStory") },
        { label: "$(sync) Update story", run: run("crit.updateStory") },
        { label: "$(arrow-right) Next story hunk", run: run("crit.story.nextHunk") },
        { label: "$(arrow-left) Previous story hunk", run: run("crit.story.prevHunk") },
        { label: "$(output) Open Critter output", run: (): void => output.show(true) },
      ],
      { placeHolder: "Critter" },
    );
    await picked?.run();
  };

  return {
    disposables: [
      vscode.commands.registerCommand("crit.menu", menu),
      registry.registerWorkspaceCommand("crit.loadComments", (ws) => ws.loadComments()),
      registry.registerWorkspaceCommand("crit.showStatus", async (ws): Promise<StatusOutcome> => {
        const outcome = await runStatus({ critPath: ws.critPath, cwd: ws.folder.uri.fsPath });
        output.appendLine(formatStatus(ws.folder.name, outcome));
        return outcome;
      }),
      registry.registerWorkspaceCommand("crit.dumpReview", (ws) => ws.dumpReview()),
      registry.registerWorkspaceCommand("crit.createInitialCommit", createInitialCommit),
    ],
  };
}

function formatStatus(folderName: string, outcome: StatusOutcome): string {
  const head = `[${new Date().toISOString()}] crit status in ${folderName}`;
  switch (outcome.kind) {
    case "missing-binary":
      return `${head}: ${describeFailure(outcome)}. Install crit (${INSTALL_URL}) or set crit.path.`;
    case "failed":
      return `${head}: ${describeFailure(outcome)}`;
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

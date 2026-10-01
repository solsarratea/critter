import * as vscode from "vscode";
import { describeFailure, runStatus, type StatusOutcome } from "../crit/cli";
import { shellQuote } from "../crit/shell";
import { openTerminal } from "../editor/terminal";
import type { CritWorkspace, FinishOutcome } from "../workspace/critWorkspace";
import { type ContextFailure, INSTALL_URL } from "../workspace/registry";
import type { CommandDeps } from "./deps";

export interface ReviewActions {
  finishReview(): Promise<FinishOutcome | ContextFailure>;
}

/** The review as a whole: start and finish a session, status, dump, the status bar menu. */
export function reviewCommands({ registry, output }: CommandDeps): {
  actions: ReviewActions;
  disposables: vscode.Disposable[];
} {
  // --no-open: the review happens in the editor, crit's browser UI stays closed
  const startReview = (ws: CritWorkspace): void => {
    openTerminal("crit", ws.folder, `${shellQuote(ws.critPath)} --no-open`);
  };

  const finishReview: ReviewActions["finishReview"] = () =>
    registry.withWorkspace(undefined, async (ws) => {
      const outcome = await ws.finishReview();
      if (outcome.kind === "no-session") {
        const start = "Start review";
        void vscode.window
          .showInformationMessage("Crit: finishing a review needs a running crit session in this folder.", start)
          .then((choice) => {
            if (choice === start) startReview(ws);
          });
      } else if (outcome.kind === "ok") {
        void vscode.window.setStatusBarMessage(
          outcome.approved ? "Crit: review approved." : "Crit: review finished; the agent has the comments.",
          5000,
        );
      }
      return outcome;
    });

  const menu = async (): Promise<void> => {
    const run = (command: string) => (): Thenable<unknown> => vscode.commands.executeCommand(command);
    const picked = await vscode.window.showQuickPick(
      [
        { label: "$(hubot) Address comments with agent", run: run("crit.addressComments") },
        { label: "$(check-all) Finish review", run: run("crit.finishReview") },
        { label: "$(play) Start review", run: run("crit.startReview") },
        { label: "$(diff) Open diff against review base", run: run("crit.openDiff") },
        { label: "$(refresh) Refresh comments", run: run("crit.loadComments") },
        { label: "$(info) Show status", run: run("crit.showStatus") },
        { label: "$(list-unordered) Dump review", run: run("crit.dumpReview") },
        { label: "$(book) Open story", run: run("crit.openStory") },
        { label: "$(arrow-right) Next story hunk", run: run("crit.story.nextHunk") },
        { label: "$(arrow-left) Previous story hunk", run: run("crit.story.prevHunk") },
        { label: "$(output) Open Crit output", run: (): void => output.show(true) },
      ],
      { placeHolder: "Crit" },
    );
    await picked?.run();
  };

  return {
    actions: { finishReview },
    disposables: [
      vscode.commands.registerCommand("crit.menu", menu),
      vscode.commands.registerCommand("crit.finishReview", () => finishReview()),
      vscode.commands.registerCommand("crit.startReview", () =>
        registry.withWorkspace(undefined, async (ws) => {
          startReview(ws);
          return { kind: "ok" as const };
        }),
      ),
      registry.registerWorkspaceCommand("crit.loadComments", (ws) => ws.loadComments()),
      registry.registerWorkspaceCommand("crit.showStatus", async (ws): Promise<StatusOutcome> => {
        const outcome = await runStatus({ critPath: ws.critPath, cwd: ws.folder.uri.fsPath });
        output.appendLine(formatStatus(ws.folder.name, outcome));
        return outcome;
      }),
      registry.registerWorkspaceCommand("crit.dumpReview", (ws) => ws.dumpReview()),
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

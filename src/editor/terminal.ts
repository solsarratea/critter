import * as vscode from "vscode";
import { writeAgentPrompt } from "../crit/agentFiles";
import { promptPointer } from "../crit/agentPrompt";
import { shellQuote } from "../crit/shell";

// xterm bracketed paste: the agent takes the text as one paste, not as keystrokes, so
// the newlines inside the prompt do not submit it line by line.
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

const NO_BROWSER_PLAN_REVIEW = { CRIT_PLAN_REVIEW: "off" };

function openTerminal(name: string, folder: vscode.WorkspaceFolder): vscode.Terminal {
  return vscode.window.createTerminal({ name, cwd: folder.uri, env: NO_BROWSER_PLAN_REVIEW });
}

/** One "crit agent" terminal per folder. It only ever receives a pointer to the prompt
 *  file, never review text, since it may be back at a shell. */
export class AgentTerminals implements vscode.Disposable {
  private readonly byFolder = new Map<string, vscode.Terminal>();
  private readonly agentEnded = new Set<vscode.Terminal>();
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = vscode.Disposable.from(
      vscode.window.onDidCloseTerminal((closed) => {
        this.agentEnded.delete(closed);
        for (const [key, terminal] of this.byFolder) {
          if (terminal === closed) this.byFolder.delete(key);
        }
      }),
      vscode.window.onDidStartTerminalShellExecution(({ terminal }) => this.agentEnded.delete(terminal)),
      vscode.window.onDidEndTerminalShellExecution(({ terminal }) => {
        if (this.owns(terminal)) this.agentEnded.add(terminal);
      }),
    );
  }

  /** True while the agent runs in the folder's terminal. Without shell integration the
   *  editor does not report the end of the agent, so an open terminal counts as live. */
  isLive(folder: vscode.WorkspaceFolder): boolean {
    const terminal = this.open(folder);
    return terminal !== undefined && !this.agentEnded.has(terminal);
  }

  private open(folder: vscode.WorkspaceFolder): vscode.Terminal | undefined {
    const terminal = this.byFolder.get(folder.uri.toString());
    return terminal?.exitStatus === undefined ? terminal : undefined;
  }

  private owns(terminal: vscode.Terminal): boolean {
    return [...this.byFolder.values()].includes(terminal);
  }

  run(folder: vscode.WorkspaceFolder, agentCommand: string, prompt: string): void {
    let pointer: string;
    try {
      pointer = promptPointer(writeAgentPrompt(folder.uri.fsPath, prompt));
    } catch (error: unknown) {
      void vscode.window.showErrorMessage(
        `Critter: cannot hand the prompt to the agent: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    const key = folder.uri.toString();
    const open = this.open(folder);
    if (open !== undefined && this.isLive(folder)) {
      open.show(true);
      open.sendText(`${PASTE_START}${pointer}${PASTE_END}`, false);
      open.sendText("\r", false);
      return;
    }
    if (open === undefined) this.byFolder.get(key)?.dispose();
    const terminal = open ?? openTerminal("crit agent", folder);
    this.byFolder.set(key, terminal);
    this.agentEnded.delete(terminal);
    terminal.show(true);
    terminal.sendText(`${agentCommand} ${shellQuote(pointer)}`, true);
  }

  dispose(): void {
    this.subscription.dispose();
    this.byFolder.clear();
    this.agentEnded.clear();
  }
}

import * as vscode from "vscode";
import { writeAgentPrompt } from "../crit/agentFiles";
import { promptPointer } from "../crit/agentPrompt";
import { shellQuote } from "../crit/shell";

// xterm bracketed paste: the agent takes the text as one paste, not as keystrokes, so
// the newlines inside the prompt do not submit it line by line.
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

const NO_BROWSER_PLAN_REVIEW = { CRIT_PLAN_REVIEW: "off" };

/** Opens a fresh integrated terminal in `folder`, shows it, and runs `line`. */
function openTerminal(name: string, folder: vscode.WorkspaceFolder, line: string): vscode.Terminal {
  const terminal = vscode.window.createTerminal({ name, cwd: folder.uri, env: NO_BROWSER_PLAN_REVIEW });
  terminal.show(true);
  terminal.sendText(line, true);
  return terminal;
}

/** One "crit agent" terminal per folder. It only ever receives a pointer to the prompt
 *  file, never review text, since it may be back at a shell. */
export class AgentTerminals implements vscode.Disposable {
  private readonly byFolder = new Map<string, vscode.Terminal>();
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = vscode.window.onDidCloseTerminal((closed) => {
      for (const [key, terminal] of this.byFolder) {
        if (terminal === closed) this.byFolder.delete(key);
      }
    });
  }

  isLive(folder: vscode.WorkspaceFolder): boolean {
    const live = this.byFolder.get(folder.uri.toString());
    return live !== undefined && live.exitStatus === undefined;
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
    const live = this.byFolder.get(key);
    if (live !== undefined && live.exitStatus === undefined) {
      live.show(true);
      live.sendText(`${PASTE_START}${pointer}${PASTE_END}`, false);
      live.sendText("\r", false);
      return;
    }
    live?.dispose();
    this.byFolder.set(key, openTerminal("crit agent", folder, `${agentCommand} ${shellQuote(pointer)}`));
  }

  dispose(): void {
    this.subscription.dispose();
    this.byFolder.clear();
  }
}

import * as vscode from "vscode";
import { shellQuote } from "../crit/shell";

// xterm bracketed paste: the agent takes the text as one paste, not as keystrokes, so
// the newlines inside the prompt do not submit it line by line.
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

/** One "crit agent" terminal per folder. The first hand-off starts the agent with the
 *  prompt as its argument; later ones are pasted into the running session. */
/** Opens a fresh integrated terminal in `folder`, shows it, and runs `line`. */
export function openTerminal(name: string, folder: vscode.WorkspaceFolder, line: string): vscode.Terminal {
  const terminal = vscode.window.createTerminal({ name, cwd: folder.uri });
  terminal.show(true);
  terminal.sendText(line, true);
  return terminal;
}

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

  run(folder: vscode.WorkspaceFolder, agentCommand: string, prompt: string): void {
    const key = folder.uri.toString();
    const live = this.byFolder.get(key);
    if (live !== undefined && live.exitStatus === undefined) {
      live.show(true);
      live.sendText(`${PASTE_START}${prompt}${PASTE_END}`, false);
      live.sendText("\r", false);
      return;
    }
    live?.dispose();
    this.byFolder.set(key, openTerminal("crit agent", folder, `${agentCommand} ${shellQuote(prompt)}`));
  }

  dispose(): void {
    this.subscription.dispose();
    this.byFolder.clear();
  }
}

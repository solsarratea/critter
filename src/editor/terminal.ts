import * as vscode from "vscode";
import { shellQuote } from "../crit/shell";

type HandOff = "started" | "continued";

// xterm bracketed paste: the agent takes the text as one paste, not as keystrokes, so
// the newlines inside the prompt do not submit it line by line.
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

/** One "crit agent" terminal per folder. The first hand-off starts the agent with the
 *  prompt as its argument; later ones are pasted into the running session. */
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

  run(folder: vscode.WorkspaceFolder, agentCommand: string, prompt: string): HandOff {
    const key = folder.uri.toString();
    const live = this.byFolder.get(key);
    if (live !== undefined && live.exitStatus === undefined) {
      live.show(true);
      live.sendText(`${PASTE_START}${prompt}${PASTE_END}`, false);
      live.sendText("\r", false);
      return "continued";
    }
    live?.dispose();
    const terminal = vscode.window.createTerminal({ name: "crit agent", cwd: folder.uri });
    this.byFolder.set(key, terminal);
    terminal.show(true);
    terminal.sendText(`${agentCommand} ${shellQuote(prompt)}`, true);
    return "started";
  }

  dispose(): void {
    this.subscription.dispose();
    this.byFolder.clear();
  }
}

import * as vscode from "vscode";

/** A fresh "crit agent" terminal per run: without shell integration there is no way to
 *  know whether the previous agent finished, so nothing is ever typed into a running one.
 *  Terminals whose process has exited are closed on the next run. */
export class AgentTerminals implements vscode.Disposable {
  private readonly open = new Set<vscode.Terminal>();
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = vscode.window.onDidCloseTerminal((closed) => this.open.delete(closed));
  }

  run(folder: vscode.WorkspaceFolder, line: string): void {
    for (const terminal of this.open) {
      if (terminal.exitStatus !== undefined) {
        terminal.dispose();
        this.open.delete(terminal);
      }
    }
    const terminal = vscode.window.createTerminal({ name: "crit agent", cwd: folder.uri });
    this.open.add(terminal);
    terminal.show(true);
    terminal.sendText(line, true);
  }

  dispose(): void {
    this.subscription.dispose();
    this.open.clear();
  }
}

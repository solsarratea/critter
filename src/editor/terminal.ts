import * as fs from "node:fs";
import * as vscode from "vscode";
import { writeAgentPrompt } from "../crit/agentFiles";
import { agentExecutable, findExecutable } from "../crit/agentLaunch";
import { promptPointer } from "../crit/agentPrompt";
import type { Failed } from "../crit/cli";

const TERMINAL_NAME = "crit agent";
const NO_BROWSER_PLAN_REVIEW = { CRIT_PLAN_REVIEW: "off" };
const START_MS = 5_000;

export type AgentChoice =
  | { readonly kind: "terminal"; readonly terminal: vscode.Terminal }
  | { readonly kind: "start" };

export type HandOff =
  | { readonly kind: "copied"; readonly terminal: string }
  | { readonly kind: "launched" }
  | { readonly kind: "cancelled" }
  | Failed;

const keyOf = (folder: vscode.WorkspaceFolder): string => folder.uri.toString();
const failed = (message: string): Failed => ({ kind: "failed", message });
const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export class AgentTerminals implements vscode.Disposable {
  private readonly selected = new Map<string, vscode.Terminal>();
  private readonly starting = new Map<vscode.Terminal, number>();
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = vscode.window.onDidCloseTerminal((closed) => this.closed(closed));
  }

  private selection(folder: vscode.WorkspaceFolder): vscode.Terminal | undefined {
    const terminal = this.selected.get(keyOf(folder));
    if (terminal?.exitStatus === undefined) return terminal;
    this.selected.delete(keyOf(folder));
    return undefined;
  }

  disconnect(folder: vscode.WorkspaceFolder): void {
    this.selected.delete(keyOf(folder));
  }

  async handOff(
    folder: vscode.WorkspaceFolder,
    prompt: string,
    options: { readonly reselect?: boolean; readonly answer?: AgentChoice } = {},
  ): Promise<HandOff> {
    const current = options.reselect === true ? undefined : this.selection(folder);
    const choice: AgentChoice | undefined =
      current !== undefined ? { kind: "terminal", terminal: current } : (options.answer ?? (await this.ask()));
    if (choice === undefined) return { kind: "cancelled" };
    let pointer: string;
    try {
      pointer = promptPointer(writeAgentPrompt(folder.uri.fsPath, prompt));
    } catch (error: unknown) {
      return failed(`cannot hand the prompt to the agent: ${describe(error)}`);
    }
    if (choice.kind === "start") {
      const terminal = this.start(folder, pointer);
      if ("kind" in terminal) return terminal;
      this.selected.set(keyOf(folder), terminal);
      return { kind: "launched" };
    }
    const { terminal } = choice;
    const closed = () => terminal.exitStatus !== undefined || !vscode.window.terminals.includes(terminal);
    if (closed()) return failed("The selected terminal closed. Choose another terminal and try again.");
    try {
      await vscode.env.clipboard.writeText(pointer);
    } catch (error: unknown) {
      return failed(`Cannot copy the agent instruction: ${describe(error)}`);
    }
    if (closed()) return failed("Instruction copied, but the selected terminal closed. Choose another terminal.");

    this.selected.set(keyOf(folder), choice.terminal);
    choice.terminal.show(false);
    return { kind: "copied", terminal: choice.terminal.name };
  }

  launch(folder: vscode.WorkspaceFolder, prompt: string): { readonly kind: "launched" } | Failed {
    let pointer: string;
    try {
      pointer = promptPointer(writeAgentPrompt(folder.uri.fsPath, prompt));
    } catch (error: unknown) {
      return failed(`cannot hand the prompt to the agent: ${describe(error)}`);
    }
    const terminal = this.start(folder, pointer);
    return "kind" in terminal ? terminal : { kind: "launched" };
  }

  dispose(): void {
    this.subscription.dispose();
    this.selected.clear();
    this.starting.clear();
  }

  private async ask(): Promise<AgentChoice | undefined> {
    const useExisting = "Use existing terminal";
    const startAgent = "Start agent";
    const first = await vscode.window.showQuickPick(
      [
        {
          label: useExisting,
          detail: "Critter copies a short instruction. You paste it into your agent and submit it.",
        },
        {
          label: startAgent,
          detail: "Critter starts the agent in a new terminal, with the instruction as its argument.",
        },
      ],
      { placeHolder: "Critter: where does your agent run?" },
    );
    if (first === undefined) return undefined;
    if (first.label === startAgent) return { kind: "start" };
    const open = vscode.window.terminals.filter((terminal) => terminal.exitStatus === undefined);
    if (open.length === 0) {
      void vscode.window.showWarningMessage(
        'Critter: no terminal is open. Start your agent in a terminal, or choose "Start agent".',
      );
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      open.map((terminal, i) => ({
        label: terminal.name,
        description: terminal === vscode.window.activeTerminal ? "active" : `terminal ${i + 1}`,
        terminal,
      })),
      { placeHolder: "Critter: the terminal where your agent runs" },
    );
    return picked === undefined ? undefined : { kind: "terminal", terminal: picked.terminal };
  }

  private start(folder: vscode.WorkspaceFolder, pointer: string): vscode.Terminal | Failed {
    const config = vscode.workspace.getConfiguration("crit", folder);
    const name = agentExecutable(
      config.inspect<string>("agentExecutable")?.globalValue ?? "",
      config.inspect<string>("agentCommand")?.globalValue,
    );
    if (!name)
      return failed("Replace crit.agentCommand with crit.agentExecutable and put each argument in crit.agentArgs.");
    const found = findExecutable(name, process.env, folder.uri.fsPath, isFile);
    if (!found) return failed(`cannot find the agent program "${name}". Set crit.agentExecutable to its full path.`);
    const args = config.get<unknown>("agentArgs", []);
    if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string"))
      return failed("Set crit.agentArgs to an array of strings.");
    const terminal = vscode.window.createTerminal({
      name: TERMINAL_NAME,
      cwd: folder.uri,
      env: NO_BROWSER_PLAN_REVIEW,
      shellPath: found,
      shellArgs: [...args, pointer],
    });
    this.starting.set(terminal, Date.now());
    terminal.show(false);
    return terminal;
  }

  private closed(terminal: vscode.Terminal): void {
    for (const [key, selected] of this.selected) if (selected === terminal) this.selected.delete(key);
    const started = this.starting.get(terminal);
    this.starting.delete(terminal);
    const code = terminal.exitStatus?.code;
    if (started === undefined || Date.now() - started > START_MS || code === undefined || code === 0) return;
    void vscode.window.showErrorMessage(
      `Critter: the agent ended at once with exit code ${code}. The comments stay open for the next hand-off.`,
    );
  }
}

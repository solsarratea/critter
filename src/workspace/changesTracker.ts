import * as vscode from "vscode";
import { nodeExec } from "../crit/cli";
import { diffHunks } from "../crit/gitRepo";
import type { Hunk } from "../crit/hunkIndex";
import { gitPath } from "../editor/baseDiff";

export class ChangesTracker implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<readonly Hunk[] | undefined>();
  readonly onDidChange = this.emitter.event;
  private hunks: readonly Hunk[] | undefined;
  private key = "";

  constructor(private readonly cwd: string) {}

  get current(): readonly Hunk[] | undefined {
    return this.hunks;
  }

  async refresh(base: string | undefined): Promise<void> {
    if (base === undefined) {
      if (this.hunks !== undefined) {
        this.hunks = undefined;
        this.emitter.fire(undefined);
      }
      return;
    }
    const key = `${base}:${Date.now()}`;
    this.key = key;
    const hunks = await diffHunks({ exec: nodeExec, gitPath: gitPath(), cwd: this.cwd, base });
    if (key !== this.key) return; // a newer run is in flight
    this.hunks = hunks;
    this.emitter.fire(hunks);
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

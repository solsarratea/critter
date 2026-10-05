import * as vscode from "vscode";
import { type ReviewState, statusText, statusTooltip } from "./statusText";

export class CritStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;

  constructor(command: string) {
    this.item = vscode.window.createStatusBarItem("crit.status", vscode.StatusBarAlignment.Left, 50);
    this.item.name = "Critter";
    this.item.command = command;
  }

  get text(): string {
    return this.item.text;
  }

  show(state: ReviewState, folderName: string): void {
    this.item.text = statusText(state);
    this.item.tooltip = statusTooltip(state, folderName);
    this.item.show();
  }

  hide(): void {
    this.item.hide();
  }

  dispose(): void {
    this.item.dispose();
  }
}

import * as vscode from "vscode";
import type { Hunk } from "../../crit/hunkIndex";
import type { ReviewFile } from "../../crit/reviewFile";
import { countBadge, TreeSurface } from "../treeSurface";
import { type ChangedFile, changesTreeModel, describeChange } from "./changesTreeModel";

export class ChangesTree extends TreeSurface<ChangedFile> {
  private files: readonly ChangedFile[] = [];

  constructor(private readonly openDiffCommand: string) {
    super("crit.changes");
  }

  update(
    folder: vscode.Uri,
    hunks: readonly Hunk[] | undefined,
    review: ReviewFile | undefined,
    base: string | undefined,
  ): void {
    this.files = changesTreeModel(hunks, review);
    this.render(
      folder,
      base === undefined ? "" : `vs ${base.slice(0, 7)}`,
      countBadge(this.files.length, "changed file"),
    );
  }

  clear(): void {
    this.files = [];
    this.render(undefined, "");
  }

  revealFile(path: string): Promise<void> {
    const file = this.files.find((f) => f.path === path);
    return file === undefined ? Promise.resolve() : this.revealElement(file, false);
  }

  snapshot(): readonly string[] {
    return this.files.map((f) => `${f.path} (${describeChange(f)})`);
  }

  getTreeItem(file: ChangedFile): vscode.TreeItem {
    const item = new vscode.TreeItem(file.path);
    item.description = describeChange(file);
    if (this.folder !== undefined) {
      const uri = vscode.Uri.joinPath(this.folder, file.path);
      item.resourceUri = uri;
      item.iconPath = vscode.ThemeIcon.File;
      item.command = { command: this.openDiffCommand, title: "Open diff", arguments: [uri] };
    }
    return item;
  }

  getChildren(file?: ChangedFile): ChangedFile[] {
    return file === undefined ? [...this.files] : [];
  }
}

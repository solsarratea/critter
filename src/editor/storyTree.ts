import * as vscode from "vscode";
import type { ReviewFile } from "../crit/reviewFile";
import { type ResolvedStory, type StoryNode, storyTreeModel } from "./storyTreeModel";

export class StoryTree implements vscode.TreeDataProvider<StoryNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<StoryNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private nodes: readonly StoryNode[] = [];
  private folder: vscode.Uri | undefined;
  private readonly view: vscode.TreeView<StoryNode>;

  constructor(private readonly revealCommand: string) {
    this.view = vscode.window.createTreeView("crit.story", { treeDataProvider: this, showCollapseAll: true });
  }

  update(
    folder: vscode.Uri | undefined,
    resolved: ResolvedStory | undefined,
    review: ReviewFile | undefined,
    readChapters: ReadonlySet<string> = new Set(),
  ): void {
    this.folder = folder;
    this.nodes = storyTreeModel(resolved, review, readChapters);
    void vscode.commands.executeCommand("setContext", "crit.hasStory", this.nodes.length > 0);
    this.view.description = resolved === undefined ? "" : `${resolved.chapters.length} chapters`;
    this.changed.fire(undefined);
  }

  snapshot(): readonly string[] {
    const lines: string[] = [];
    const walk = (node: StoryNode, depth: number): void => {
      const pad = "  ".repeat(depth);
      switch (node.kind) {
        case "coverage":
          lines.push(`${pad}coverage: ${node.label}`);
          break;
        case "prologue":
          lines.push(`${pad}prologue: ${node.title}`);
          for (const child of node.children) walk(child, depth + 1);
          break;
        case "text":
          lines.push(`${pad}${node.detail === undefined ? "" : `${node.detail}: `}${node.label}`);
          break;
        case "chapter":
          lines.push(
            `${pad}${node.index}. ${node.chapter.title} (${node.chapter.hunks.length} hunks, ${node.openComments} open${node.read ? ", read" : ""})`,
          );
          for (const child of node.children) walk(child, depth + 1);
          break;
        case "hunk":
          lines.push(`${pad}${node.hunk.filePath}:${node.hunk.newStart ?? "stale"}`);
          break;
        case "support":
          lines.push(`${pad}support (${node.hunkCount} hunks)`);
          for (const child of node.children) walk(child, depth + 1);
          break;
      }
    };
    for (const node of this.nodes) walk(node, 0);
    return lines;
  }

  getTreeItem(node: StoryNode): vscode.TreeItem {
    switch (node.kind) {
      case "coverage": {
        const item = new vscode.TreeItem(node.label);
        item.iconPath = new vscode.ThemeIcon("warning");
        item.tooltip = "Some hunks of the diff are not placed in a chapter; re-author the story to place them.";
        return item;
      }
      case "prologue": {
        const item = new vscode.TreeItem(node.title, vscode.TreeItemCollapsibleState.Expanded);
        item.iconPath = new vscode.ThemeIcon("book");
        item.description = "prologue";
        return item;
      }
      case "text": {
        const item = new vscode.TreeItem(node.label);
        if (node.detail !== undefined) {
          item.description = node.detail;
          item.iconPath = new vscode.ThemeIcon(
            node.detail === "risk" ? "alert" : node.detail === "change" ? "diff" : "info",
          );
        }
        item.tooltip = node.label;
        return item;
      }
      case "chapter": {
        const item = new vscode.TreeItem(
          `${node.index}. ${node.chapter.title}`,
          vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.description = `${node.chapter.hunks.length} hunk${node.chapter.hunks.length === 1 ? "" : "s"}${node.openComments > 0 ? ` · ${node.openComments} open` : ""}${node.read ? " · read" : ""}`;
        item.tooltip = node.chapter.summary;
        item.iconPath = new vscode.ThemeIcon(node.read ? "check" : "bookmark");
        item.contextValue = node.read ? "chapter-read" : "chapter";
        return item;
      }
      case "hunk":
        return this.hunkItem(node);
      case "support": {
        const item = new vscode.TreeItem("Supporting changes", vscode.TreeItemCollapsibleState.Collapsed);
        item.description = `${node.hunkCount} hunk${node.hunkCount === 1 ? "" : "s"}`;
        item.iconPath = new vscode.ThemeIcon("archive");
        return item;
      }
    }
  }

  getChildren(node?: StoryNode): StoryNode[] {
    if (node === undefined) return [...this.nodes];
    return "children" in node ? [...node.children] : [];
  }

  dispose(): void {
    this.view.dispose();
    this.changed.dispose();
  }

  private hunkItem(node: Extract<StoryNode, { kind: "hunk" }>): vscode.TreeItem {
    const { hunk } = node;
    const stale = hunk.newStart === undefined;
    const item = new vscode.TreeItem(`${hunk.filePath}:${stale ? "?" : hunk.newStart}`);
    item.description = [
      hunk.status,
      stale ? "stale" : undefined,
      node.openComments > 0 ? `${node.openComments} open` : undefined,
    ]
      .filter((x) => x !== undefined)
      .join(" · ");
    item.tooltip = stale
      ? "The diff changed since the story was written; this hunk no longer matches."
      : `${hunk.filePath} at line ${hunk.newStart}`;
    if (this.folder !== undefined) {
      item.resourceUri = vscode.Uri.joinPath(this.folder, hunk.filePath);
      item.iconPath = vscode.ThemeIcon.File;
      if (!stale) {
        item.command = {
          command: this.revealCommand,
          title: "Reveal hunk",
          arguments: [item.resourceUri, hunk.newStart, hunk.newLength ?? 1],
        };
      }
    }
    return item;
  }
}

import * as vscode from "vscode";
import type { ReviewFile } from "../../crit/reviewFile";
import { TreeSurface } from "../treeSurface";
import type { ResolvedStory } from "./resolvedStory";
import { type StoryNode, storyTreeModel } from "./storyTreeModel";
import type { WalkStop } from "./storyWalk";

export class StoryTree extends TreeSurface<StoryNode> {
  private nodes: readonly StoryNode[] = [];
  private current: WalkStop | undefined;

  constructor(private readonly revealCommand: string) {
    super("crit.story", { showCollapseAll: true });
  }

  update(
    folder: vscode.Uri,
    resolved: ResolvedStory | undefined,
    review: ReviewFile | undefined,
    readChapters: ReadonlySet<string>,
    current: WalkStop | undefined,
  ): void {
    this.nodes = storyTreeModel(resolved, review, readChapters);
    this.current = current;
    const outdated = resolved?.freshness?.outdated !== undefined;
    this.render(
      folder,
      resolved === undefined ? "" : `${resolved.chapters.length} chapters${outdated ? " · out of date" : ""}`,
    );
  }

  clear(): void {
    this.nodes = [];
    this.current = undefined;
    this.render(undefined, "");
  }

  async revealChapter(chapterId: string, focus: boolean): Promise<void> {
    if (!focus && !this.visible) return;
    const node = this.nodes.find((n) => n.kind === "chapter" && n.chapter.id === chapterId);
    if (node !== undefined) await this.revealElement(node, focus);
  }

  async revealStop(stop: WalkStop): Promise<void> {
    if (!this.visible) return;
    const chapter = this.nodes.find((n) => n.kind === "chapter" && n.chapter.id === stop.chapterId);
    const hunk =
      chapter !== undefined && "children" in chapter
        ? chapter.children.find((n) => n.kind === "hunk" && n.hunk === stop.hunk)
        : undefined;
    if (hunk !== undefined) await this.revealElement(hunk, false);
  }

  getParent(node: StoryNode): StoryNode | undefined {
    const holds = (parent: StoryNode): boolean => "children" in parent && parent.children.includes(node);
    return this.nodes.find(holds);
  }

  protected override render(folder: vscode.Uri | undefined, description: string): void {
    void vscode.commands.executeCommand("setContext", "crit.hasStory", this.nodes.length > 0);
    super.render(folder, description);
  }

  snapshot(): readonly string[] {
    const lines: string[] = [];
    const walk = (node: StoryNode, depth: number): void => {
      const pad = "  ".repeat(depth);
      switch (node.kind) {
        case "coverage":
          lines.push(`${pad}coverage: ${node.label}`);
          break;
        case "origin":
          lines.push(`${pad}${node.written}${node.outdated === undefined ? "" : ` · out of date: ${node.outdated}`}`);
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
      case "origin": {
        const { written, outdated } = node;
        if (outdated === undefined) {
          const item = new vscode.TreeItem(written);
          item.tooltip = `${written}. The story still matches the diff.`;
          item.iconPath = new vscode.ThemeIcon("history");
          return item;
        }
        const item = new vscode.TreeItem("Story out of date");
        item.description = outdated;
        item.tooltip = `${written}. ${outdated}. Click to have the agent rewrite the story from the current diff.`;
        item.iconPath = new vscode.ThemeIcon("warning");
        item.command = { command: "crit.updateStory", title: "Update story" };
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
        const reading = this.current?.chapterId === node.chapter.id;
        item.description = `${node.chapter.hunks.length} hunk${node.chapter.hunks.length === 1 ? "" : "s"}${node.openComments > 0 ? ` · ${node.openComments} open` : ""}${node.read ? " · read" : ""}${reading ? " · reading" : ""}`;
        item.tooltip = node.chapter.summary;
        item.iconPath = new vscode.ThemeIcon(reading ? "debug-stackframe" : node.read ? "check" : "bookmark");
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

  private hunkItem(node: Extract<StoryNode, { kind: "hunk" }>): vscode.TreeItem {
    const { hunk } = node;
    const stale = hunk.newStart === undefined;
    const here = this.current?.hunk === hunk;
    const item = new vscode.TreeItem(`${hunk.filePath}:${stale ? "?" : hunk.newStart}`);
    item.description = [
      hunk.status,
      stale ? "stale" : undefined,
      node.openComments > 0 ? `${node.openComments} open` : undefined,
      here ? "here" : undefined,
    ]
      .filter((x) => x !== undefined)
      .join(" · ");
    item.tooltip = stale
      ? "The diff changed since the story was written; this hunk no longer matches."
      : `${hunk.filePath} at line ${hunk.newStart}`;
    if (this.folder !== undefined) {
      item.resourceUri = vscode.Uri.joinPath(this.folder, hunk.filePath);
      item.iconPath = here ? new vscode.ThemeIcon("debug-stackframe") : vscode.ThemeIcon.File;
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

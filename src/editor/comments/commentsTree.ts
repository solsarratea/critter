import * as vscode from "vscode";
import { openCount, type ReviewFile } from "../../crit/reviewFile";
import { countBadge, TreeSurface } from "../treeSurface";
import { type CommentNode, type CommentsTreeModel, commentsTreeModel, type FileNode } from "./commentsTreeModel";

type Node = { kind: "comment"; node: CommentNode } | { kind: "file"; node: FileNode };

const commentNode = (node: CommentNode): Node => ({ kind: "comment", node });
const fileNode = (node: FileNode): Node => ({ kind: "file", node });

/** "Review comments" view: review-level comments, then files with their comments. */
export class CommentsTree extends TreeSurface<Node> {
  private model: CommentsTreeModel = commentsTreeModel(undefined);

  constructor(private readonly revealCommand: string) {
    super("crit.comments", { showCollapseAll: true });
  }

  update(folder: vscode.Uri, review: ReviewFile | undefined): void {
    this.model = commentsTreeModel(review);
    const open = review === undefined ? 0 : openCount(review);
    this.render(folder, vscode.workspace.asRelativePath(folder, true), countBadge(open, "open crit comment"));
  }

  clear(): void {
    this.model = commentsTreeModel(undefined);
    this.render(undefined, "");
  }

  /** Labels in tree order, for the extension API and tests. */
  snapshot(): readonly string[] {
    return [
      ...this.model.reviewLevel.map((c) => `review: ${c.label}`),
      ...this.model.files.flatMap((f) => [
        `file: ${f.path} (${f.open}/${f.total})`,
        ...f.comments.map((c) => `  ${c.detail}: ${c.label}`),
      ]),
    ];
  }

  getTreeItem(element: Node): vscode.TreeItem {
    if (element.kind === "file") return this.fileItem(element.node);
    return this.commentItem(element.node);
  }

  getChildren(element?: Node): Node[] {
    if (element === undefined) {
      return [...this.model.reviewLevel.map(commentNode), ...this.model.files.map(fileNode)];
    }
    return element.kind === "file" ? element.node.comments.map(commentNode) : [];
  }

  private fileItem(file: FileNode): vscode.TreeItem {
    const item = new vscode.TreeItem(file.path, vscode.TreeItemCollapsibleState.Expanded);
    item.description = `${file.open} open / ${file.total}`;
    if (this.folder !== undefined) {
      item.resourceUri = vscode.Uri.joinPath(this.folder, file.path);
      item.iconPath = vscode.ThemeIcon.File;
    }
    if (file.status !== undefined) item.tooltip = `${file.path} (${file.status})`;
    return item;
  }

  private commentItem(comment: CommentNode): vscode.TreeItem {
    const item = new vscode.TreeItem(comment.label, vscode.TreeItemCollapsibleState.None);
    item.description =
      comment.detail + (comment.replies > 0 ? ` · ${comment.replies} repl${comment.replies === 1 ? "y" : "ies"}` : "");
    item.iconPath = new vscode.ThemeIcon(
      comment.resolved ? "check" : comment.scope === "review" ? "comment-discussion" : "comment",
    );
    item.tooltip = `${comment.id}\n${comment.label}`;
    if (comment.path !== undefined && this.folder !== undefined) {
      item.command = {
        command: this.revealCommand,
        title: "Reveal",
        arguments: [vscode.Uri.joinPath(this.folder, comment.path), comment.id, comment.startLine, comment.endLine],
      };
    }
    return item;
  }
}

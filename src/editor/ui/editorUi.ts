import * as vscode from "vscode";
import type { CritWorkspace } from "../../workspace/critWorkspace";
import { ChangesTree } from "./changesTree";
import { CommentsTree } from "./commentsTree";
import { CritStatusBar } from "./statusBar";
import { StoryDocumentProvider } from "./storyDocument";
import { StoryTree } from "./storyTree";

export class EditorUI implements vscode.Disposable {
  readonly statusBar = new CritStatusBar("crit.menu");
  readonly changes = new ChangesTree("crit.openDiff");
  readonly tree = new CommentsTree("crit.revealComment");
  readonly storyTree = new StoryTree("crit.revealHunk");
  readonly storyDocuments: StoryDocumentProvider;
  private readonly flash = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor("editor.findMatchHighlightBackground"),
    isWholeLine: true,
  });

  constructor(renderStory: (folder: vscode.Uri) => string | undefined) {
    this.storyDocuments = new StoryDocumentProvider(renderStory);
  }

  render(active: CritWorkspace | undefined): void {
    if (active === undefined) {
      this.statusBar.hide();
      this.changes.clear();
      this.tree.clear();
      this.storyTree.clear();
      return;
    }
    this.statusBar.show(active.state(), active.folder.name);
    this.changes.update(active.folder.uri, active.changes, active.review, active.baseRef);
    this.tree.update(active.folder.uri, active.review);
    this.storyTree.update(active.folder.uri, active.story.resolved, active.review, active.story.readChapters());
  }

  async showStoryPreview(ws: CritWorkspace): Promise<void> {
    const uri = StoryDocumentProvider.uriFor(ws.folder);
    const document = await vscode.workspace.openTextDocument(uri);
    await vscode.languages.setTextDocumentLanguage(document, "markdown");
    await vscode.commands.executeCommand("markdown.showPreviewToSide", uri);
  }

  async revealAndFlash(uri: vscode.Uri, line: number, length: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const last = Math.max(0, document.lineCount - 1);
    const start = Math.min(last, Math.max(0, line - 1));
    const end = Math.min(last, start + Math.max(1, length) - 1);
    const range = new vscode.Range(start, 0, end, document.lineAt(end).text.length);
    const editor = await vscode.window.showTextDocument(document, {
      selection: new vscode.Range(range.start, range.start),
      preserveFocus: false,
    });
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    editor.setDecorations(this.flash, [range]);
    setTimeout(() => editor.setDecorations(this.flash, []), 1200);
  }

  dispose(): void {
    this.statusBar.dispose();
    this.changes.dispose();
    this.tree.dispose();
    this.storyTree.dispose();
    this.storyDocuments.dispose();
    this.flash.dispose();
  }
}

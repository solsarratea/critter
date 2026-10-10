import * as vscode from "vscode";
import type { ResolvedStory } from "./resolvedStory";
import { type StoryNote, storyNotes } from "./storyNotes";

export interface NoteAt {
  readonly folder: vscode.WorkspaceFolder;
  readonly chapterId: string;
  readonly filePath: string;
  readonly oldStart: number;
}

export class StoryNoteThreads implements vscode.Disposable {
  private readonly controller = vscode.comments.createCommentController("crit-story", "Critter story");
  private readonly byFolder = new Map<string, { readonly key: string; readonly threads: vscode.CommentThread[] }>();
  private readonly hunks = new Map<vscode.CommentThread, NoteAt>();
  private readonly latest = new Map<
    string,
    { readonly folder: vscode.WorkspaceFolder; readonly resolved: ResolvedStory }
  >();
  private shown = true;

  update(folder: vscode.WorkspaceFolder, resolved: ResolvedStory | undefined): void {
    if (resolved === undefined) this.latest.delete(folder.uri.toString());
    else this.latest.set(folder.uri.toString(), { folder, resolved });
    this.apply(folder, resolved);
  }

  setShown(shown: boolean): void {
    if (shown === this.shown) return;
    this.shown = shown;
    for (const { folder, resolved } of this.latest.values()) this.apply(folder, resolved);
  }

  private apply(folder: vscode.WorkspaceFolder, resolved: ResolvedStory | undefined): void {
    const notes = resolved === undefined || !this.shown || !this.enabled(folder) ? [] : storyNotes(resolved);
    const key = JSON.stringify(notes);
    if (this.byFolder.get(folder.uri.toString())?.key === key) return;
    this.clear(folder);
    if (notes.length === 0) return;
    const threads = notes.map((note) => this.thread(folder, note));
    this.byFolder.set(folder.uri.toString(), { key, threads });
  }

  hunkOf(thread: unknown): NoteAt | undefined {
    return typeof thread === "object" && thread !== null ? this.hunks.get(thread as vscode.CommentThread) : undefined;
  }

  clear(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    for (const thread of this.byFolder.get(key)?.threads ?? []) {
      this.hunks.delete(thread);
      thread.dispose();
    }
    this.byFolder.delete(key);
  }

  dispose(): void {
    for (const entry of this.byFolder.values()) for (const thread of entry.threads) thread.dispose();
    this.byFolder.clear();
    this.latest.clear();
    this.hunks.clear();
    this.controller.dispose();
  }

  private enabled(folder: vscode.WorkspaceFolder): boolean {
    return vscode.workspace.getConfiguration("crit", folder).get<boolean>("storyNotes", true);
  }

  private thread(folder: vscode.WorkspaceFolder, note: StoryNote): vscode.CommentThread {
    const uri = vscode.Uri.joinPath(folder.uri, note.filePath);
    const range = new vscode.Range(note.line, 0, note.line, 0);
    const comment: vscode.Comment = {
      body: new vscode.MarkdownString(note.body),
      mode: vscode.CommentMode.Preview,
      author: { name: note.heading },
    };
    const thread = this.controller.createCommentThread(uri, range, [comment]);
    thread.label = note.label;
    thread.canReply = false;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    thread.contextValue = note.hunk === undefined ? "support" : "chapter";
    if (note.hunk !== undefined) {
      this.hunks.set(thread, { folder, filePath: note.filePath, ...note.hunk });
    }
    return thread;
  }
}

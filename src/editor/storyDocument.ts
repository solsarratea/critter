import * as vscode from "vscode";

export const STORY_SCHEME = "crit-story";

export class StoryDocumentProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly render: (folder: vscode.Uri) => string | undefined) {}

  static uriFor(folder: vscode.WorkspaceFolder): vscode.Uri {
    return vscode.Uri.from({ scheme: STORY_SCHEME, path: `/${folder.name}/story.md`, query: folder.uri.toString() });
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    const folder = vscode.Uri.parse(uri.query);
    return this.render(folder) ?? "# No story\n\nThis branch has no crit story yet.\n";
  }

  refresh(folder: vscode.WorkspaceFolder): void {
    this.changed.fire(StoryDocumentProvider.uriFor(folder));
  }

  dispose(): void {
    this.changed.dispose();
  }
}

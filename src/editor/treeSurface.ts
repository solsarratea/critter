import * as vscode from "vscode";

export abstract class TreeSurface<T> implements vscode.TreeDataProvider<T>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<T | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  protected folder: vscode.Uri | undefined;
  private readonly view: vscode.TreeView<T>;

  constructor(id: string, options: { readonly showCollapseAll?: boolean } = {}) {
    this.view = vscode.window.createTreeView(id, { treeDataProvider: this, ...options });
  }

  abstract getTreeItem(element: T): vscode.TreeItem;
  abstract getChildren(element?: T): T[];

  protected async revealElement(element: T, focus: boolean): Promise<void> {
    try {
      await this.view.reveal(element, { select: true, focus, expand: true });
    } catch {
      // reveal rejects for an element the tree no longer holds; there is nothing to show then
    }
  }

  get visible(): boolean {
    return this.view.visible;
  }

  get onDidChangeVisibility(): vscode.Event<boolean> {
    return (listener, thisArgs, disposables) =>
      this.view.onDidChangeVisibility((e) => listener.call(thisArgs, e.visible), undefined, disposables);
  }

  protected render(folder: vscode.Uri | undefined, description: string, badge?: vscode.ViewBadge): void {
    this.folder = folder;
    this.view.description = description;
    this.view.badge = badge;
    this.changed.fire(undefined);
  }

  dispose(): void {
    this.view.dispose();
    this.changed.dispose();
  }
}

export function countBadge(count: number, noun: string): vscode.ViewBadge | undefined {
  return count > 0 ? { value: count, tooltip: `${count} ${noun}${count === 1 ? "" : "s"}` } : undefined;
}

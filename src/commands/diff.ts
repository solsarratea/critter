import * as vscode from "vscode";
import { BASE_SCHEME } from "../editor/changes/baseDiff";
import {
  type ChangeStop,
  type Cursor,
  changeBreadcrumb,
  changedLines,
  changesWalk,
  sideOfCursor,
} from "../editor/changes/changesTreeModel";
import type { WalkDirection } from "../editor/walk";
import type { CritWorkspace } from "../workspace/critWorkspace";
import type { ContextFailure } from "../workspace/registry";
import type { CommandDeps } from "./deps";

export type OpenDiffOutcome =
  | { readonly kind: "ok"; readonly original: vscode.Uri }
  | { readonly kind: "no-base" }
  | { readonly kind: "no-file" };

export type WalkChangesOutcome =
  | { readonly kind: "ok"; readonly stop: ChangeStop; readonly breadcrumb: string }
  | { readonly kind: "no-changes" }
  | { readonly kind: "end" };

export interface DiffActions {
  openDiff(uri: vscode.Uri): Promise<OpenDiffOutcome | ContextFailure>;
  walkChanges(direction: WalkDirection): Promise<WalkChangesOutcome | ContextFailure>;
}

/** The diff against the review base and the Changes view. */
export function diffCommands({ registry, ui }: CommandDeps): {
  actions: DiffActions;
  disposables: vscode.Disposable[];
} {
  const openDiff: DiffActions["openDiff"] = (uri) =>
    registry.withWorkspace(uri, async (ws) => {
      const original = ws.originalUri(uri);
      if (original === undefined) {
        void vscode.window.showInformationMessage(
          "Critter: no base commit for this file (not a git repository with commits, or outside the folder).",
        );
        return { kind: "no-base" };
      }
      const name = vscode.workspace.asRelativePath(uri, false);
      await vscode.commands.executeCommand("vscode.diff", original, uri, `${name} (crit base ↔ working tree)`);
      return { kind: "ok", original };
    });

  const cursorIn = (ws: CritWorkspace): Cursor | undefined => {
    const editor = vscode.window.activeTextEditor;
    if (editor === undefined || editor.document.uri.scheme !== "file") return undefined;
    if (vscode.workspace.getWorkspaceFolder(editor.document.uri)?.uri.toString() !== ws.folder.uri.toString()) {
      return undefined;
    }
    return {
      path: vscode.workspace.asRelativePath(editor.document.uri, false),
      line: editor.selection.active.line + 1,
    };
  };

  const inBaseDiff = (): boolean => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return input instanceof vscode.TabInputTextDiff && input.original.scheme === BASE_SCHEME;
  };

  const walkChanges: DiffActions["walkChanges"] = (direction) =>
    registry.withWorkspace(undefined, async (ws): Promise<WalkChangesOutcome> => {
      const walk = changesWalk(ws.changes);
      if (walk.stops.length === 0) {
        void vscode.window.setStatusBarMessage("Critter: no changes against the base", 2000);
        return { kind: "no-changes" };
      }
      const cursor = cursorIn(ws);
      const next =
        cursor === undefined
          ? walk.step(-1, direction)
          : walk.stepFrom((stop) => sideOfCursor(stop.hunk, cursor), direction);
      const stop = walk.stops[next];
      if (stop === undefined) {
        void vscode.window.setStatusBarMessage(
          direction === 1 ? "Critter: last change" : "Critter: first change",
          2000,
        );
        return { kind: "end" };
      }
      const uri = vscode.Uri.joinPath(ws.folder.uri, stop.hunk.path);
      const lines = changedLines(stop.hunk);
      await ui.revealAndFlash(uri, lines.start, lines.length, inBaseDiff() ? ws.originalUri(uri) : undefined);
      void ui.changes.revealFile(stop.hunk.path);
      const breadcrumb = changeBreadcrumb(stop);
      void vscode.window.setStatusBarMessage(`Critter: ${breadcrumb}`, 2000);
      return { kind: "ok", stop, breadcrumb };
    });

  const refreshChanges = (uri?: vscode.Uri): void => {
    void registry.active(uri)?.refreshChanges();
  };

  return {
    actions: { openDiff, walkChanges },
    disposables: [
      vscode.commands.registerCommand("crit.openDiff", (target?: unknown): Promise<unknown> => {
        const uri = target instanceof vscode.Uri ? target : vscode.window.activeTextEditor?.document.uri;
        if (uri === undefined) {
          void vscode.commands.executeCommand("crit.changes.focus");
          return Promise.resolve({ kind: "no-file" as const });
        }
        return openDiff(uri);
      }),
      vscode.commands.registerCommand("crit.changes.refresh", () => refreshChanges()),
      vscode.commands.registerCommand("crit.changes.nextHunk", () => walkChanges(1)),
      vscode.commands.registerCommand("crit.changes.prevHunk", () => walkChanges(-1)),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (document.uri.scheme === "file") refreshChanges(document.uri);
      }),
    ],
  };
}

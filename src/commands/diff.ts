import * as vscode from "vscode";
import type { ContextFailure } from "../workspace/registry";
import type { CommandDeps } from "./deps";

export type OpenDiffOutcome =
  | { readonly kind: "ok"; readonly original: vscode.Uri }
  | { readonly kind: "no-base" }
  | { readonly kind: "no-file" };

export interface DiffActions {
  openDiff(uri: vscode.Uri): Promise<OpenDiffOutcome | ContextFailure>;
}

/** The diff against the review base and the Changes view. */
export function diffCommands({ registry }: CommandDeps): { actions: DiffActions; disposables: vscode.Disposable[] } {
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

  const refreshChanges = (uri?: vscode.Uri): void => {
    void registry.active(uri)?.refreshChanges();
  };

  return {
    actions: { openDiff },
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
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (document.uri.scheme === "file") refreshChanges(document.uri);
      }),
    ],
  };
}

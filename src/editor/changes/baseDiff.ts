import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as vscode from "vscode";
import { nodeExec } from "../../crit/cli";
import { decodeBaseQuery, encodeBaseQuery, isMissingAtRef, isSafeRef, showArgs } from "../../crit/gitBase";
import { diffHunks } from "../../crit/gitRepo";
import type { Hunk } from "../../crit/hunkIndex";

export const BASE_SCHEME = "crit-base";

/** URI whose content is `relativePath` as it was at `ref` in `folder`. */
function baseUri(folder: vscode.WorkspaceFolder, relativePath: string, ref: string): vscode.Uri {
  return vscode.Uri.from({
    scheme: BASE_SCHEME,
    path: `/${relativePath}`,
    query: encodeBaseQuery({ folder: folder.uri.fsPath, ref }),
  });
}

/** Serves `crit-base:` documents by running `git show` in the folder. */
export class BaseContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly log: (text: string) => void) {}

  provideTextDocumentContent(uri: vscode.Uri): Promise<string | undefined> {
    const query = decodeBaseQuery(uri.query);
    const relativePath = uri.path.replace(/^\//, "");
    if (query === undefined || relativePath === "" || !isSafeRef(query.ref)) return Promise.resolve(undefined);
    // git runs repo-controlled config (core.fsmonitor, hooks): only in trusted, open folders.
    if (!vscode.workspace.isTrusted || !isWorkspaceFolder(query.folder)) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      execFile(
        gitPath(),
        [...showArgs(query.ref, relativePath)],
        { cwd: query.folder, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, windowsHide: true },
        (error, stdout, stderr) => {
          if (!error) {
            resolve(stdout);
          } else if (isMissingAtRef(String(stderr))) {
            resolve(""); // added on the branch: everything is new
          } else {
            this.log(
              `crit-base: git show failed for ${relativePath} at ${query.ref}: ${String(stderr).trim() || error.message}`,
            );
            resolve(undefined);
          }
        },
      );
    });
  }
}

/** The working tree against one base commit, per folder. Two views of the same diff: the
 *  editor's gutter markers (quick diff, computed by VS Code from `originalUri`) and the hunk
 *  list (computed here with `git diff`) that the Changes view lists. */
export class BaseDiff implements vscode.Disposable {
  private readonly sourceControl: vscode.SourceControl;
  private readonly emitter = new vscode.EventEmitter<readonly Hunk[] | undefined>();
  readonly onDidChange = this.emitter.event;
  private ref: string | undefined;
  private current: readonly Hunk[] | undefined;
  private key = "";

  constructor(
    private readonly folder: vscode.WorkspaceFolder,
    private readonly relativeTo: (uri: vscode.Uri) => string | undefined,
  ) {
    this.sourceControl = vscode.scm.createSourceControl(sourceControlId(folder), "Critter", folder.uri);
    this.sourceControl.inputBox.visible = false;
    this.sourceControl.count = 0;
    this.install();
  }

  get baseRef(): string | undefined {
    return this.ref;
  }

  get hunks(): readonly Hunk[] | undefined {
    return this.current;
  }

  /** Moves the base and recomputes the hunks; the gutter follows because the provider is re-set. */
  setBase(ref: string | undefined): void {
    const next = ref === "" ? undefined : ref;
    if (next !== this.ref) {
      this.ref = next;
      this.install(); // re-setting the provider makes the editor recompute its diffs
    }
    void this.refresh();
  }

  /** Recomputes the hunks against the current base; only the latest run lands. */
  async refresh(): Promise<void> {
    const base = this.ref;
    if (base === undefined) {
      if (this.current !== undefined) {
        this.current = undefined;
        this.emitter.fire(undefined);
      }
      return;
    }
    const key = `${base}:${Date.now()}`;
    this.key = key;
    const hunks = await diffHunks({ exec: nodeExec, gitPath: gitPath(), cwd: this.folder.uri.fsPath, base });
    if (key !== this.key) return; // a newer run is in flight
    this.current = hunks;
    this.emitter.fire(hunks);
  }

  originalUri(uri: vscode.Uri): vscode.Uri | undefined {
    if (this.ref === undefined) return undefined;
    const relativePath = this.relativeTo(uri);
    return relativePath === undefined ? undefined : baseUri(this.folder, relativePath, this.ref);
  }

  dispose(): void {
    this.sourceControl.dispose();
    this.emitter.dispose();
  }

  private install(): void {
    this.sourceControl.quickDiffProvider = { provideOriginalResource: (uri) => this.originalUri(uri) };
  }
}

function isWorkspaceFolder(fsPath: string): boolean {
  return (vscode.workspace.workspaceFolders ?? []).some((f) => f.uri.scheme === "file" && f.uri.fsPath === fsPath);
}

/** The git extension's `git.path` setting when set, else `git` on PATH. */
export function gitPath(): string {
  const configured = vscode.workspace.getConfiguration("git").get<string | string[] | null>("path");
  if (typeof configured === "string" && configured !== "") return configured;
  if (Array.isArray(configured) && typeof configured[0] === "string" && configured[0] !== "") return configured[0];
  return "git";
}

/** Unique per folder URI; two folders with the same name must not share an id. */
function sourceControlId(folder: vscode.WorkspaceFolder): string {
  return `crit-${createHash("sha1").update(folder.uri.toString()).digest("hex").slice(0, 12)}`;
}

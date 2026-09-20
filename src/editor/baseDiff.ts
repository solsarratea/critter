import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as vscode from "vscode";
import { decodeBaseQuery, encodeBaseQuery, isMissingAtRef, showArgs } from "../crit/gitBase";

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
    if (query === undefined || relativePath === "") return Promise.resolve(undefined);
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

/** Per-folder quick diff: the editor paints gutter markers against the review base. */
export class BaseQuickDiff implements vscode.Disposable {
  private readonly sourceControl: vscode.SourceControl;
  private ref: string | undefined;

  constructor(
    private readonly folder: vscode.WorkspaceFolder,
    private readonly relativeTo: (uri: vscode.Uri) => string | undefined,
  ) {
    this.sourceControl = vscode.scm.createSourceControl(sourceControlId(folder), "Crit", folder.uri);
    this.sourceControl.inputBox.visible = false;
    this.sourceControl.count = 0;
    this.install();
  }

  get baseRef(): string | undefined {
    return this.ref;
  }

  setBase(ref: string | undefined): void {
    const next = ref === "" ? undefined : ref;
    if (next === this.ref) return;
    this.ref = next;
    this.install(); // re-setting the provider makes the editor recompute its diffs
  }

  originalUri(uri: vscode.Uri): vscode.Uri | undefined {
    if (this.ref === undefined) return undefined;
    const relativePath = this.relativeTo(uri);
    return relativePath === undefined ? undefined : baseUri(this.folder, relativePath, this.ref);
  }

  dispose(): void {
    this.sourceControl.dispose();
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

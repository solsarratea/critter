import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, extensionId, runCrit, waitFor } from "../../helpers/main";

type CritApi = {
  baseRef(uri: vscode.Uri): string | undefined;
  originalUri(uri: vscode.Uri): vscode.Uri | undefined;
  openDiff(uri: vscode.Uri): Promise<{ kind: string }>;
  threads(): ReadonlyArray<{ id: string }>;
};

suite("Step 8: diff against the review base", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);
  const api = (): CritApi => vscode.extensions.getExtension(extensionId())?.exports as CritApi;
  const git = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.email=r@example.com", "-c", "user.name=Reviewer", ...args], {
      cwd: workspace(),
      encoding: "utf8",
    });
  const tracked = (): vscode.Uri => vscode.Uri.file(path.join(workspace(), "base.ts"));

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(tracked().fsPath, "const a = 1;\nconst b = 2;\n");
    git("add", "-A");
    git("commit", "-qm", "base");
    fs.writeFileSync(tracked().fsPath, "const a = 1;\nconst b = 2;\nconst c = 3;\n");
    fs.writeFileSync(path.join(workspace(), "added.ts"), "export {};\n");
    // The first commit created the `main` branch; a refresh re-resolves (branch
    // switching is step 12). No comment yet: the base must come from git detection.
    await vscode.commands.executeCommand("crit.loadComments");
    await waitFor(() => api().baseRef(tracked()) !== undefined, 5000, "base ref detected from git");
  });
  suiteTeardown(async () => {
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
  });

  test("without a review the base is detected from git (HEAD on the default branch)", () => {
    assert.equal(api().baseRef(tracked()), git("rev-parse", "HEAD").trim());
  });

  test("with a review the base is the review file's base_ref", async () => {
    await crit("comment", "--author", "Reviewer", "base.ts:3", "New line");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    assert.equal(api().baseRef(tracked()), git("rev-parse", "HEAD").trim());
  });

  test("the crit-base document holds the file as committed, not the working copy", async () => {
    const original = api().originalUri(tracked());
    assert.ok(original);
    assert.equal(original.scheme, "crit-base");
    const document = await vscode.workspace.openTextDocument(original);
    assert.equal(document.getText(), "const a = 1;\nconst b = 2;\n");
  });

  test("a file added on the branch has an empty base", async () => {
    const original = api().originalUri(vscode.Uri.file(path.join(workspace(), "added.ts")));
    assert.ok(original);
    assert.equal((await vscode.workspace.openTextDocument(original)).getText(), "");
  });

  test("Open Diff opens the diff editor for a reviewed file", async () => {
    const outcome = await api().openDiff(tracked());
    assert.equal(outcome.kind, "ok");
    await waitFor(
      () => vscode.window.tabGroups.activeTabGroup.activeTab?.label.includes("base.ts") === true,
      3000,
      "diff tab",
    );
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  });
});

suite("Step 8: base content provider gate", () => {
  test("a crit-base URI naming a folder outside the workspace yields no content", async () => {
    const outside = vscode.Uri.from({
      scheme: "crit-base",
      path: "/README.md",
      query: JSON.stringify({
        folder: path.dirname(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "/"),
        ref: "HEAD",
      }),
    });
    await assert.rejects(
      () => Promise.resolve(vscode.workspace.openTextDocument(outside)),
      "no document for a folder that is not open",
    );
  });
});

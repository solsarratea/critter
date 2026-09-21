import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, extensionId, prepareStoryWorkspace, runCrit, waitFor } from "../../helpers/main";

type CritApi = { threads(): ReadonlyArray<{ id: string }>; storySnapshot(): readonly string[] };

suite("Step 14: story tree", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);
  const api = (): CritApi => vscode.extensions.getExtension(extensionId())?.exports as CritApi;
  let scratch = "";

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    this.timeout(30_000);
    scratch = await prepareStoryWorkspace(workspace(), "chapter", "Tree story");
    await vscode.commands.executeCommand("crit.loadComments");
    await waitFor(() => api().storySnapshot().length > 0, 8000, "story tree filled by the watcher");
  });
  suiteTeardown(async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await crit("stop").catch(() => "");
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
    await waitFor(() => api().storySnapshot().length === 0, 5000, "story tree emptied");
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  test("the tree lists prologue, the chapter with its hunks, and support", () => {
    const snapshot = api().storySnapshot();
    assert.equal(snapshot[0], "prologue: Tree story");
    assert.ok(snapshot.includes("1. Edits (2 hunks, 0 open)"), snapshot.join("\n"));
    assert.ok(snapshot.includes("  chapter.txt:1") && snapshot.includes("  chapter.txt:9"), snapshot.join("\n"));
  });

  test("revealing a hunk opens the file at its working-tree line", async () => {
    const uri = vscode.Uri.file(path.join(workspace(), "chapter.txt"));
    await vscode.commands.executeCommand("crit.revealHunk", uri, 9, 4);
    const editor = vscode.window.activeTextEditor;
    assert.equal(editor?.document.uri.fsPath, uri.fsPath);
    assert.equal(editor?.selection.start.line, 8);
  });
});

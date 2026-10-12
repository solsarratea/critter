import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, clearComments, crit, workspace } from "../helpers";

suite("Step 10: sidebar tree", () => {
  suiteSetup(function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "tree.ts"), "let t = 1;\nlet u = 2;\nlet v = 3;\n");
  });
  teardown(async () => {
    await clearComments();
  });

  test("shows review-level, file-level and line comments in order", async () => {
    await crit("comment", "--author", "Reviewer", "overall note");
    await crit("comment", "--author", "Reviewer", "tree.ts", "file note");
    await crit("comment", "--author", "Reviewer", "tree.ts:2-3", "line note");
    await waitFor(() => api().treeSnapshot().length === 4, 3000, "tree filled");
    assert.deepEqual(api().treeSnapshot(), [
      "review: overall note",
      "file: tree.ts (2/2)",
      "  file · Reviewer: file note",
      "  L2–3 · Reviewer: line note",
    ]);
  });

  test("a file leaves the tree once its last open comment is resolved", async () => {
    await crit("comment", "--author", "Reviewer", "tree.ts:1", "only note");
    await waitFor(() => api().treeSnapshot().length === 2, 3000, "file listed");
    const id = api().threads()[0]?.id ?? "";
    const outcome = await api().reply(id, "Done", true);
    assert.equal(outcome.kind, "ok");
    await waitFor(() => api().treeSnapshot().length === 0, 3000, "file removed");
  });

  test("revealing a line comment opens the file with the comment's lines selected", async () => {
    await crit("comment", "--author", "Reviewer", "tree.ts:2-3", "line note");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    const uri = vscode.Uri.file(path.join(workspace(), "tree.ts"));
    await vscode.commands.executeCommand("crit.revealComment", uri, id, 2, 3);
    const editor = vscode.window.activeTextEditor;
    assert.equal(editor?.document.uri.fsPath, uri.fsPath);
    assert.equal(editor?.selection.start.line, 1);
    assert.equal(editor?.selection.end.line, 2);
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  });
});

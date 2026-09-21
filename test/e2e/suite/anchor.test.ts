import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, extensionId, runCrit, waitFor } from "../../helpers/main";

type CritApi = { threads(): ReadonlyArray<{ id: string; startLine: number; endLine: number; anchorState: string }> };

suite("Step 11: re-anchor drifted comments", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);
  const api = (): CritApi => vscode.extensions.getExtension(extensionId())?.exports as CritApi;
  const file = (): string => path.join(workspace(), "drift.ts");

  suiteSetup(function () {
    if (!critOnPath()) this.skip();
  });
  teardown(async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
  });

  test("a thread follows its text after lines are inserted above it on disk", async () => {
    fs.writeFileSync(file(), "const a = 1;\nconst b = 2;\nconst target = 3;\nconst d = 4;\n");
    await crit("comment", "--author", "Reviewer", "drift.ts:3", "Rename target");
    await waitFor(() => api().threads().length === 1, 3000, "thread at crit's line");
    assert.equal(api().threads()[0]?.startLine, 3);

    fs.writeFileSync(
      file(),
      "// one\n// two\n// three\n// four\n// five\nconst a = 1;\nconst b = 2;\nconst target = 3;\nconst d = 4;\n",
    );
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file()));
    await vscode.window.showTextDocument(document);
    await waitFor(() => api().threads()[0]?.startLine === 8, 3000, "thread moved to line 8");
    assert.equal(api().threads()[0]?.anchorState, "moved");
  });

  test("a thread whose text is gone keeps its line and is labelled drifted", async () => {
    fs.writeFileSync(file(), "const a = 1;\nconst gone = 2;\nconst c = 3;\n");
    await crit("comment", "--author", "Reviewer", "drift.ts:2", "Remove gone");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    fs.writeFileSync(file(), "const a = 1;\nconst c = 3;\n");
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file()));
    await vscode.window.showTextDocument(document);
    await waitFor(() => api().threads()[0]?.anchorState === "drifted", 3000, "labelled drifted");
    assert.equal(api().threads()[0]?.startLine, 2, "line kept when the text cannot be found");
  });
});

import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, extensionId, runCrit, waitFor } from "../../helpers/main";

type CritApi = { statusBarText(): string; threads(): ReadonlyArray<{ id: string }> };

suite("Step 7: status bar", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);
  const api = (): CritApi => vscode.extensions.getExtension(extensionId())?.exports as CritApi;

  suiteSetup(function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "status.ts"), "let s = 1;\n");
  });
  teardown(async () => {
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
  });

  test("counts follow comments and resolutions live", async () => {
    await waitFor(() => api().statusBarText().includes("no review"), 3000, "no-review text");
    await crit("comment", "--author", "Reviewer", "status.ts:1", "Rename s");
    await waitFor(() => api().statusBarText().includes("1 open"), 3000, "one open");
    const id = api().threads()[0]?.id ?? "";
    await crit("comment", "--reply-to", id, "--path", "status.ts", "--resolve", "Done");
    await waitFor(() => api().statusBarText().includes("0 open"), 3000, "resolved");
    assert.match(api().statusBarText(), /round 1/);
  });

  test("the menu command is registered", async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes("crit.menu"));
  });
});

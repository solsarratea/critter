import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, extensionId, runCrit, waitFor } from "../../helpers/main";

type CritApi = {
  threads(): ReadonlyArray<{ id: string; path: string; startLine: number; resolved: boolean; items: number }>;
};

suite("Step 4: threads follow the review file", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);
  const api = (): CritApi => {
    const exported: unknown = vscode.extensions.getExtension(extensionId())?.exports;
    assert.ok(exported && typeof exported === "object" && "threads" in exported, "extension exports its API");
    return exported as CritApi;
  };

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "sync.ts"), "let x = 1;\nlet y = 2;\n");
    await vscode.commands.executeCommand("crit.loadComments");
  });
  teardown(async () => {
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
  });

  test("a comment added by the CLI appears without running any command", async () => {
    await crit("comment", "--author", "Reviewer", "sync.ts:2", "Use const");
    await waitFor(() => api().threads().length === 1, 3000, "thread from the watcher");
    assert.equal(api().threads()[0]?.startLine, 2);
  });

  test("a reply and resolution update the existing thread in place", async () => {
    await crit("comment", "--author", "Reviewer", "sync.ts:1", "Rename x");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    await crit("comment", "--author", "Agent", "--reply-to", id, "--path", "sync.ts", "--resolve", "Renamed");
    await waitFor(() => api().threads()[0]?.resolved === true, 3000, "resolved in place");
    assert.equal(api().threads()[0]?.id, id, "same thread, not a replacement");
    assert.equal(api().threads()[0]?.items, 2);
  });
});

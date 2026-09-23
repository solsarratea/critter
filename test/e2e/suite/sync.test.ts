import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, clearComments, crit, workspace } from "../helpers";

suite("Step 4: threads follow the review file", () => {
  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "sync.ts"), "let x = 1;\nlet y = 2;\n");
    await vscode.commands.executeCommand("crit.loadComments");
  });
  teardown(async () => {
    await clearComments();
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

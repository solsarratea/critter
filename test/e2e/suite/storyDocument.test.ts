import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { critOnPath, prepareStoryWorkspace, waitFor } from "../../helpers/main";
import { api, clearComments, crit, waitForStory, workspace } from "../helpers";

suite("Step 16: rendered story document", () => {
  let scratch = "";

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    this.timeout(30_000);
    scratch = await prepareStoryWorkspace(workspace(), "doc", "Doc story");
    await vscode.commands.executeCommand("crit.loadComments");
    await waitForStory("Doc story");
  });
  suiteTeardown(async () => {
    if (!critOnPath()) return; // the setup skipped, so there is nothing to clean up
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await crit("stop").catch(() => "");
    await clearComments();
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  test("the markdown carries the prologue and the chapter, linked to the Story view instead of listing its hunks", () => {
    const md = api().storyMarkdown() ?? "";
    assert.match(md, /^# Doc story\n/);
    assert.match(md, /## 1\. Edits/);
    assert.match(md, /\[Show in Story view\]\([a-z-]+:\/\/[^/)]+\/story\/chapter\?[^)\s]+\)/, md);
    assert.ok(!md.includes("[doc.txt:9]"), md);
  });

  test("Open Story opens a markdown preview of the crit-story document", async () => {
    const outcome = await api().openStory();
    assert.equal(outcome.kind, "ok");
    await waitFor(
      () => vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label.includes("story.md"))),
      5000,
      "a story preview tab",
    );
  });
});

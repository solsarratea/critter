import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { critOnPath, prepareStoryWorkspace } from "../../helpers/main";
import { api, clearComments, crit, waitForStory, workspace } from "../helpers";

suite("Step 13: parse the story and build the hunk index", () => {
  let scratch = "";

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    this.timeout(30_000);
    scratch = await prepareStoryWorkspace(workspace(), "story", "Two edits");
    await vscode.commands.executeCommand("crit.loadComments");
    await waitForStory("Two edits");
  });
  suiteTeardown(async () => {
    if (!critOnPath()) return; // the setup skipped, so there is nothing to clean up
    await crit("stop").catch(() => "");
    await clearComments();
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  test("chapter hunks resolve to working-tree lines and nothing is stale", () => {
    const story = api().resolvedStory();
    assert.ok(story);
    assert.deepEqual(
      story.chapters.map((c) => [c.id, c.title, c.hunks.map((h) => [h.filePath, h.oldStart, h.newStart])]),
      [
        [
          "ch1",
          "Edits",
          [
            ["story.txt", 1, 1],
            ["story.txt", 9, 9],
          ],
        ],
      ],
    );
    assert.equal(story.placed, 2);
    assert.equal(story.stale, 0);
  });
});

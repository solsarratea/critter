import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { critOnPath, prepareStoryWorkspace, waitFor } from "../../helpers/main";
import { api, clearComments, crit, git, waitForStory, workspace } from "../helpers";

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
    if (!critOnPath()) return;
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

  test("a new commit clears the story, its notes and the comments", async function () {
    this.timeout(20_000);
    assert.ok(api().resolvedStory(), "the story is there before the commit");
    await crit("comment", "--author", "Reviewer", "story.txt:2", "Why upper case?");
    await waitFor(() => api().threads().length === 1, 5000, "the comment is a thread before the commit");
    git("add", "-A");
    git("commit", "-qm", "story edits landed");
    await waitFor(() => api().resolvedStory() === undefined, 10_000, "story cleared after the commit");
    assert.deepEqual(api().storySnapshot(), []);
    await waitFor(() => api().threads().length === 0, 10_000, "comments cleared after the commit");
  });
});

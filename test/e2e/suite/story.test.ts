import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { critOnPath, extensionId, prepareStoryWorkspace, runCrit, waitFor } from "../../helpers/main";

type CritApi = {
  threads(): ReadonlyArray<{ id: string }>;
  storySnapshot(): readonly string[];
  resolvedStory():
    | {
        chapters: ReadonlyArray<{
          id: string;
          title: string;
          hunks: ReadonlyArray<{ filePath: string; oldStart: number; newStart?: number }>;
        }>;
        support: ReadonlyArray<{ hunks: ReadonlyArray<unknown> }>;
        placed: number;
        stale: number;
      }
    | undefined;
};

suite("Step 13: parse the story and build the hunk index", () => {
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
    scratch = await prepareStoryWorkspace(workspace(), "story", "Two edits");
    await vscode.commands.executeCommand("crit.loadComments");
    await waitFor(() => api().resolvedStory() !== undefined, 8000, "story resolved by the watcher");
  });
  suiteTeardown(async () => {
    await crit("stop").catch(() => "");
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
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

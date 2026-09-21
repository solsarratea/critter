import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { critOnPath, extensionId, prepareStoryWorkspace, runCrit, waitFor } from "../../helpers/main";

type CritApi = {
  threads(): ReadonlyArray<{ id: string }>;
  storySnapshot(): readonly string[];
  statusBarText(): string;
  walkStory(direction: 1 | -1): Promise<{ kind: string; breadcrumb?: string; chapterRead?: boolean }>;
};

suite("Step 15: story hunk walker", () => {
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
    scratch = await prepareStoryWorkspace(workspace(), "walk", "Walk story");
    await vscode.commands.executeCommand("crit.loadComments");
    await waitFor(() => api().storySnapshot().length > 0, 8000, "story tree");
  });
  suiteTeardown(async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await crit("stop").catch(() => "");
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  test("next walks the chapter's hunks in order, reveals each, and marks the chapter read at the end", async () => {
    const first = await api().walkStory(1);
    assert.equal(first.kind, "ok");
    assert.equal(first.breadcrumb, "ch 1/1 · hunk 1/2");
    assert.equal(vscode.window.activeTextEditor?.selection.start.line, 0);
    assert.match(api().statusBarText(), /ch 1\/1 · hunk 1\/2/);
    assert.equal(first.chapterRead, false);

    const second = await api().walkStory(1);
    assert.equal(second.breadcrumb, "ch 1/1 · hunk 2/2");
    assert.equal(vscode.window.activeTextEditor?.selection.start.line, 8);
    assert.equal(second.chapterRead, true, "last hunk of the chapter marks it read");
    await waitFor(
      () =>
        api()
          .storySnapshot()
          .some((l) => l.includes(", read)")),
      3000,
      "read mark in the tree",
    );

    const end = await api().walkStory(1);
    assert.equal(end.kind, "end");
    const back = await api().walkStory(-1);
    assert.equal(back.breadcrumb, "ch 1/1 · hunk 1/2");
  });
});

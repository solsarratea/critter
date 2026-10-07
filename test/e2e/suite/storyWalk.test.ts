import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as vscode from "vscode";
import { critOnPath, prepareStoryWorkspace, waitFor } from "../../helpers/main";
import { api, type CritApi, clearComments, crit, waitForStory, workspace } from "../helpers";

suite("Step 15: story hunk walker", () => {
  let scratch = "";

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    this.timeout(30_000);
    scratch = await prepareStoryWorkspace(workspace(), "walk", "Walk story");
    await vscode.commands.executeCommand("crit.loadComments");
    await waitForStory("Walk story");
  });
  suiteTeardown(async () => {
    if (!critOnPath()) return; // the setup skipped, so there is nothing to clean up
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await crit("stop").catch(() => "");
    await clearComments();
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  const stop = (outcome: Awaited<ReturnType<CritApi["walkStory"]>>) => {
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") throw new Error("unreachable");
    return outcome;
  };

  test("next walks the chapter's hunks in order, reveals each, and marks the chapter read at the end", async () => {
    const first = stop(await api().walkStory(1));
    assert.equal(first.breadcrumb, "ch 1/1 · hunk 1/2");
    assert.equal(vscode.window.activeTextEditor?.selection.start.line, 0);
    assert.match(api().statusBarText(), /ch 1\/1 · hunk 1\/2/);
    assert.equal(first.chapterRead, false);

    const second = stop(await api().walkStory(1));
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
    const back = stop(await api().walkStory(-1));
    assert.equal(back.breadcrumb, "ch 1/1 · hunk 1/2");
  });
});

import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { StorySession } from "../../../src/workspace/storySession";
import { fixtureText, waitFor } from "../../helpers/main";
import { memoryStore } from "../../helpers/story";
import { api, type CritApi, storyFixture } from "../helpers";

suite("Step 15: story hunk walker", () => {
  storyFixture("walk", "Walk story");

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

  test("identical stories in different review files keep independent read marks", async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const session = new StorySession(
      folder,
      memoryStore(),
      () => {},
      (id) => id,
    );
    try {
      const review = {
        branch: "main",
        reviewRound: 1,
        comments: [],
        fileStatus: new Map(),
        story: JSON.parse(fixtureText("story.json")),
      };
      await session.refresh(review, "a", "HEAD");
      await session.setChapterRead("ch1", true);
      assert.ok(session.readChapters().has("ch1"));
      await session.refresh(review, "b", "HEAD");
      assert.equal(session.readChapters().size, 0);
      await session.refresh(review, "a", "HEAD");
      assert.ok(session.readChapters().has("ch1"));
    } finally {
      session.dispose();
    }
  });
});

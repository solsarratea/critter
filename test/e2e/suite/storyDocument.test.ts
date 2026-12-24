import * as assert from "node:assert/strict";

import { api, storyFixture, waitForStoryPreview } from "../helpers";

suite("Step 16: rendered story document", () => {
  storyFixture("doc", "Doc story");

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
    await waitForStoryPreview();
  });
});

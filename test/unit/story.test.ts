import * as assert from "node:assert/strict";
import { parseStory, storyHunkRefs } from "../../src/crit/story";
import { fixtureText } from "../helpers/main";

suite("parseStory", () => {
  test("reads prologue, chapters in order, support and coverage", () => {
    const result = parseStory(JSON.parse(fixtureText("story.json")));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    const story = result.value;
    assert.equal(story.prologue.title, "Login rework");
    assert.deepEqual(story.prologue.keyChanges, ["Client-side validation", "Redis session store"]);
    assert.equal(story.prologue.diagram, undefined, "empty diagram is absent");
    assert.deepEqual(
      story.chapters.map((c) => [c.id, c.title, c.hunkRefs.length]),
      [
        ["ch1", "Client validation", 2],
        ["ch2", "Redis sessions", 1],
      ],
    );
    assert.equal(story.chapters[1]?.diagram, "flowchart LR\n  app --> redis");
    assert.deepEqual(story.support[0]?.hunkRefs, [{ filePath: "package-lock.json", oldStart: 12 }]);
    assert.deepEqual(story.coverage, {
      ok: true,
      indexed: 4,
      placed: 4,
      missing: [],
      duplicated: [],
      autoRepaired: false,
    });
    assert.equal(storyHunkRefs(story).length, 4);
  });

  test("rejects a story without a prologue or with a malformed hunk ref", () => {
    assert.equal(parseStory({ chapters: [] }).ok, false);
    const bad = parseStory({ prologue: {}, chapters: [{ id: "c", hunk_refs: [{ file_path: "a" }] }] });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.match(bad.reason, /old_start required/);
  });

  test("a hunk path that leaves the repository rejects the story", () => {
    for (const filePath of ["../outside.ts", "/etc/passwd", "a/../../b", "C:\\x", "..\\x"]) {
      const result = parseStory({
        prologue: { title: "t", overview: "o", key_changes: ["k"], risks: ["r"] },
        chapters: [{ id: "c", title: "t", summary: "s", hunk_refs: [{ file_path: filePath, old_start: 1 }] }],
      });
      assert.equal(result.ok, false, filePath);
    }
  });
});

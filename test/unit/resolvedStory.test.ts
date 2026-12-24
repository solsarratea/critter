import * as assert from "node:assert/strict";
import { resolveStoryHunks } from "../../src/editor/story/resolvedStory";
import { resolvedStory } from "../helpers/story";

suite("story hunk resolution", () => {
  test("keeps chapter and support references when edits merge their hunks", () => {
    const story = resolvedStory().story;
    // The chapter references lines 1 and 40. A formerly separate support hunk sat between them.
    const support = [{ reason: "auto-repaired", hunkRefs: [{ filePath: "src/form.ts", oldStart: 20 }] }];
    const result = resolveStoryHunks({ ...story, support }, [
      { path: "src/form.ts", oldStart: 1, oldLength: 45, newStart: 1, newLength: 50, status: "modified" },
    ]);
    assert.deepEqual(
      result.chapters[0]?.hunks.map((h) => h.newStart),
      [1, 1],
    );
    assert.equal(result.support[0]?.hunks[0]?.newStart, 1);
  });

  test("matches chapter and support references, counts stale and unplaced hunks", () => {
    const expected = resolvedStory();
    const actual = resolveStoryHunks(
      expected.story,
      [
        { path: "src/form.ts", oldStart: 1, newStart: 1, newLength: 6 },
        { path: "src/form.ts", oldStart: 40, newStart: 41, newLength: 7 },
        { path: "package-lock.json", oldStart: 12, newStart: 12, newLength: 3 },
        { path: "other", oldStart: 3, newStart: 3, newLength: 1 },
      ].map((h) => ({ ...h, oldLength: 1, status: "modified" })),
    );
    assert.deepEqual(actual, { ...expected, unplaced: 1 });
  });
});

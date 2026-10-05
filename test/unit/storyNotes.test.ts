import * as assert from "node:assert/strict";
import type { ResolvedStory } from "../../src/editor/story/resolvedStory";
import { storyNotes } from "../../src/editor/story/storyNotes";
import { resolvedStory } from "../helpers/story";

function resolved(): ResolvedStory {
  return resolvedStory({
    chapters: [
      {
        id: "ch1",
        title: "Client validation",
        summary: "Validates the form before it is sent,\nso the server sees fewer bad requests.",
        hunks: [
          { filePath: "src/form.ts", oldStart: 40, newStart: 41, newLength: 7, status: "modified" },
          { filePath: "src/form.ts", oldStart: 1, newStart: 1, newLength: 6, status: "modified" },
          { filePath: "src/other.ts", oldStart: 3, newStart: 3, newLength: 1, status: "modified" },
        ],
      },
      { id: "ch2", title: "Redis sessions", summary: "s", hunks: [{ filePath: "src/form.ts", oldStart: 0 }] },
    ],
    support: [
      {
        reason: "Lockfile churn.",
        hunks: [{ filePath: "src/form.ts", oldStart: 12, newStart: 12, newLength: 3, status: "modified" }],
      },
    ],
    placed: 4,
  });
}

suite("storyNotes", () => {
  test("one note per chapter hunk, numbered as the walk numbers them; the brief only on hunk 1", () => {
    const notes = storyNotes(resolved());
    assert.deepEqual(
      notes.map((n) => [n.filePath, n.line, n.label, n.heading]),
      [
        ["src/form.ts", 39, "Story · chapter 1/2 · hunk 1/3", "Client validation"],
        ["src/form.ts", 0, "Story · chapter 1/2 · hunk 2/3", "Client validation"],
        ["src/other.ts", 1, "Story · chapter 1/2 · hunk 3/3", "Client validation"],
        ["src/form.ts", 10, "Story · supporting change", "Supporting change"],
      ],
    );
    const brief = "Validates the form before it is sent,\nso the server sees fewer bad requests.";
    assert.deepEqual(
      notes.map((n) => n.body),
      [brief, "", "", "Lockfile churn."],
    );
    assert.deepEqual(notes[0]?.hunk, { chapterId: "ch1", oldStart: 40 });
  });

  test("unplaced hunks get no note", () => {
    assert.ok(storyNotes(resolved()).every((n) => n.heading !== "Redis sessions"));
  });
});

import * as assert from "node:assert/strict";
import { parseStory } from "../../src/crit/story";
import type { ResolvedStory } from "../../src/editor/story/resolvedStory";
import type { MementoLike } from "../../src/editor/story/storyMemento";
import {
  breadcrumb,
  indexOfHunk,
  ReadMarks,
  storyFingerprint,
  storyWalk,
  WalkPosition,
  walkOrder,
} from "../../src/editor/story/storyWalk";
import { fixtureText } from "../helpers/main";
import { resolvedStory } from "../helpers/story";

function resolved(): ResolvedStory {
  return resolvedStory({
    chapters: [
      {
        id: "ch1",
        title: "A",
        summary: "",
        hunks: [
          { filePath: "a", oldStart: 1, newStart: 1, newLength: 2 },
          { filePath: "a", oldStart: 9, newStart: 10 },
        ],
      },
      {
        id: "ch2",
        title: "B",
        summary: "",
        hunks: [
          { filePath: "b", oldStart: 0 },
          { filePath: "c", oldStart: 3, newStart: 4 },
        ],
      },
    ],
    support: [],
  });
}

suite("walkOrder and step", () => {
  test("orders placed hunks by chapter and skips stale ones", () => {
    const order = walkOrder(resolved());
    assert.deepEqual(
      order.map((s) => [s.chapterId, s.hunkIndex, s.hunkCount, s.hunk.filePath, s.hunk.newStart]),
      [
        ["ch1", 0, 2, "a", 1],
        ["ch1", 1, 2, "a", 10],
        ["ch2", 0, 1, "c", 4],
      ],
    );
    assert.equal(breadcrumb(order[2] as NonNullable<(typeof order)[2]>), "ch 2/2 · hunk 1/1");
  });

  test("steps forward and back without wrapping", () => {
    const walk = storyWalk(resolved());
    assert.equal(walk.step(-1, 1), 0);
    assert.equal(walk.step(0, 1), 1);
    assert.equal(walk.step(2, 1), -1, "no stop after the last");
    assert.equal(walk.step(0, -1), -1, "no stop before the first");
    assert.equal(walk.step(-1, -1), 2, "previous from nowhere goes to the last stop");
    assert.equal(storyWalk(undefined).step(-1, 1), -1);
    assert.equal(storyWalk(undefined).step(-1, -1), -1);
  });
});

suite("ReadMarks", () => {
  function memento(): MementoLike & { store: Map<string, unknown> } {
    const store = new Map<string, unknown>();
    return {
      store,
      get: <T>(key: string) => store.get(key) as T | undefined,
      update: async (key: string, value: unknown) => {
        store.set(key, value);
      },
    };
  }

  test("marks persist per review and story fingerprint, and a new story starts clean", async () => {
    const m = memento();
    const fp = storyFingerprint(resolved());
    const marks = new ReadMarks(m, "/r/review.json", fp);
    await marks.set("ch1", true);
    assert.ok(new ReadMarks(m, "/r/review.json", fp).has("ch1"), "read from the same memento");
    assert.ok(!new ReadMarks(m, "/r/review.json", "other").has("ch1"), "a different story has no marks");
    await marks.set("ch1", false);
    assert.deepEqual([...marks.all()], []);
  });

  test("the fingerprint changes when chapters change and ignores unrelated fields", () => {
    const base = resolved();
    const same = { ...base, placed: 99 };
    assert.equal(storyFingerprint(same), storyFingerprint(base));
    const parsed = parseStory({ ...JSON.parse(fixtureText("story.json")), chapters: [] });
    assert.ok(parsed.ok);
    assert.notEqual(storyFingerprint({ ...base, story: parsed.value }), storyFingerprint(base));
  });
});

suite("chapterStep and indexOfHunk", () => {
  test("steps to the first hunk of the next or previous chapter", () => {
    const walk = storyWalk(resolved());
    assert.equal(walk.groupStep(-1, 1), 0);
    assert.equal(walk.groupStep(0, 1), 2);
    assert.equal(walk.groupStep(1, 1), 2);
    assert.equal(walk.groupStep(2, 1), -1, "no chapter after the last");
    assert.equal(walk.groupStep(2, -1), 0);
    assert.equal(walk.groupStep(1, -1), 0, "back from the second hunk goes to the chapter start");
    assert.equal(walk.groupStep(0, -1), -1, "no chapter before the first");
    assert.equal(walk.groupStep(-1, -1), 2, "from nowhere, backwards lands on the last chapter's start");
    assert.equal(storyWalk(undefined).groupStep(-1, -1), -1);
  });

  test("finds a hunk by chapter, file and old start", () => {
    const order = walkOrder(resolved());
    assert.equal(indexOfHunk(order, { chapterId: "ch1", filePath: "a", oldStart: 9 }), 1);
    assert.equal(indexOfHunk(order, { chapterId: "ch2", filePath: "a", oldStart: 9 }), -1);
  });
});

suite("WalkPosition", () => {
  test("remembers the stop per review and story, and ignores junk", async () => {
    const store = new Map<string, unknown>();
    const memento: MementoLike = {
      get: <T>(key: string) => store.get(key) as T | undefined,
      update: async (key, value) => {
        store.set(key, value);
      },
    };
    const order = walkOrder(resolved());
    const position = new WalkPosition(memento, "review.json", "fp");
    assert.equal(position.get(), undefined);
    await position.set(order[2]);
    assert.deepEqual(position.get(), { chapterId: "ch2", filePath: "c", oldStart: 3 });
    assert.equal(new WalkPosition(memento, "review.json", "other").get(), undefined);
    store.set("crit.story.position:review.json:fp", { chapterId: 1 });
    assert.equal(position.get(), undefined);
  });
});

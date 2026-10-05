import * as assert from "node:assert/strict";
import { parseReview } from "../../src/crit/reviewFile";
import { parseStory } from "../../src/crit/story";
import { storyTreeModel } from "../../src/editor/story/storyTreeModel";
import { fixtureText } from "../helpers/main";
import { resolvedStory } from "../helpers/story";

suite("storyTreeModel", () => {
  test("prologue, chapters in order and a collapsed support group", () => {
    const nodes = storyTreeModel(resolvedStory(), undefined);
    assert.deepEqual(
      nodes.map((n) => n.kind),
      ["prologue", "chapter", "chapter", "support"],
    );
    const prologue = nodes[0];
    assert.ok(prologue?.kind === "prologue");
    assert.deepEqual(
      prologue.children.map((c) => (c.kind === "text" ? [c.detail, c.label] : c.kind)),
      [
        [undefined, "The login form validates on the client and the session store moved to Redis."],
        ["change", "Client-side validation"],
        ["change", "Redis session store"],
        ["risk", "Sessions are lost on deploy"],
      ],
    );
  });

  test("a stale hunk keeps its place without a line; a coverage warning leads when placement is incomplete", () => {
    const parsed = parseStory({
      ...JSON.parse(fixtureText("story.json")),
      coverage: { ok: false, indexed: 5, placed: 3, missing: ["(x, 0)"], auto_repaired: true },
    });
    assert.ok(parsed.ok);
    const nodes = storyTreeModel(resolvedStory({ story: parsed.value, unplaced: 2 }), undefined);
    assert.equal(nodes[0]?.kind, "coverage");
    if (nodes[0]?.kind === "coverage")
      assert.match(nodes[0].label, /3\/5 hunks placed, auto-repaired into support, 1 missing/);
    const ch2 = nodes[3]; // coverage, prologue, ch1, ch2
    assert.ok(ch2?.kind === "chapter");
    assert.equal(ch2.children[0]?.kind === "hunk" ? ch2.children[0].hunk.newStart : -1, undefined);
  });

  test("crit's coverage warning is dropped when every hunk of the diff resolves into the story", () => {
    const parsed = parseStory({
      ...JSON.parse(fixtureText("story.json")),
      coverage: { ok: false, indexed: 5, placed: 3, missing: ["(x, 0)"], auto_repaired: true },
    });
    assert.ok(parsed.ok);
    const nodes = storyTreeModel(resolvedStory({ story: parsed.value, stale: 0, unplaced: 0 }), undefined);
    assert.ok(nodes.every((n) => n.kind !== "coverage"));
    const behind = storyTreeModel(resolvedStory({ story: parsed.value, stale: 0, unplaced: 2 }), undefined);
    assert.ok(
      behind.some((n) => n.kind === "coverage"),
      "kept while hunks of the diff are outside the story",
    );
  });

  test("open comments inside a hunk's lines are counted on the hunk and its chapter", () => {
    const review = parseReview(
      JSON.stringify({
        files: {
          "src/form.ts": {
            comments: [
              { id: "c1", start_line: 42, end_line: 42, body: "x" },
              { id: "c2", start_line: 42, end_line: 42, body: "y", resolved: true },
              { id: "c3", start_line: 200, end_line: 200, body: "z" },
            ],
          },
        },
      }),
    );
    assert.ok(review.ok);
    const nodes = storyTreeModel(resolvedStory(), review.value);
    const ch1 = nodes[1];
    assert.ok(ch1?.kind === "chapter");
    assert.equal(ch1.openComments, 1);
    assert.deepEqual(
      ch1.children.map((c) => (c.kind === "hunk" ? c.openComments : -1)),
      [0, 1],
    );
  });

  test("no story yields no nodes", () => {
    assert.deepEqual(storyTreeModel(undefined, undefined), []);
  });
});

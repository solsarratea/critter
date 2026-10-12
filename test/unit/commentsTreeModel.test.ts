import * as assert from "node:assert/strict";
import { parseReview } from "../../src/crit/reviewFile";
import { commentsTreeModel } from "../../src/editor/comments/commentsTreeModel";
import { fixtureText } from "../helpers/main";

suite("commentsTreeModel", () => {
  const model = () => {
    const parsed = parseReview(fixtureText("review.json"));
    assert.ok(parsed.ok);
    return commentsTreeModel(parsed.value);
  };

  test("review-level comments come first, then files with their comments", () => {
    const m = model();
    assert.deepEqual(
      m.reviewLevel.map((c) => c.label),
      ["Overall the change is small and safe"],
    );
    assert.deepEqual(
      m.files.map((f) => [f.path, f.open, f.total, f.status]),
      [
        ["notes.md", 1, 1, "modified"],
        ["src/auth.ts", 1, 2, "modified"],
      ],
    );
  });

  test("comment nodes carry location, author, resolution and reply count", () => {
    const auth = model().files[1];
    assert.deepEqual(
      auth?.comments.map((c) => [c.detail, c.replies, c.resolved]),
      [
        ["L2 · Reviewer", 1, false],
        ["L5–7 · Reviewer · resolved", 1, true],
      ],
    );
    assert.equal(model().files[0]?.comments[0]?.detail, "file · Reviewer");
  });

  test("a file whose comments are all resolved leaves the tree", () => {
    const parsed = parseReview(
      JSON.stringify({
        files: {
          "done.ts": {
            status: "modified",
            comments: [{ id: "c_1", start_line: 1, end_line: 1, body: "x", resolved: true }],
          },
          "todo.ts": {
            status: "modified",
            comments: [
              { id: "c_2", start_line: 1, end_line: 1, body: "y", resolved: true },
              { id: "c_3", start_line: 2, end_line: 2, body: "z" },
            ],
          },
        },
      }),
    );
    assert.ok(parsed.ok);
    assert.deepEqual(
      commentsTreeModel(parsed.value).files.map((f) => [f.path, f.open, f.total]),
      [["todo.ts", 1, 2]],
    );
  });

  test("long bodies are previewed on one line; no review yields an empty model", () => {
    const parsed = parseReview(JSON.stringify({ review_comments: [{ id: "r_1", body: `a\n${"x".repeat(80)}` }] }));
    assert.ok(parsed.ok);
    const label = commentsTreeModel(parsed.value).reviewLevel[0]?.label ?? "";
    assert.ok(label.startsWith("a xxx") && label.endsWith("…") && label.length === 60);
    assert.deepEqual(commentsTreeModel(undefined), { reviewLevel: [], files: [] });
  });
});

import * as assert from "node:assert/strict";
import { formatComments, missingCommentFiles, parseReview } from "../../src/crit/reviewFile";
import { fixtureText } from "../helpers/main";

suite("parseReview", () => {
  test("missing files are checked once per path and only open threads are grouped", () => {
    const parsed = parseReview(fixtureText("review.json"));
    assert.ok(parsed.ok);
    const first = parsed.value.comments.find((c) => c.path === "notes.md");
    assert.ok(first);
    const checked: string[] = [];
    const missing = missingCommentFiles(
      [...parsed.value.comments, { ...first, id: "other" }, { ...first, id: "closed", resolved: true }],
      (file) => {
        checked.push(file);
        return file !== "notes.md";
      },
    );
    assert.deepEqual(checked, ["notes.md", "src/auth.ts"]);
    assert.deepEqual([...missing], [["notes.md", [first.id, "other"]]]);
  });

  test("reads a review with review-level, file-level, line, range, reply and resolved comments", () => {
    const result = parseReview(fixtureText("review.json"));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    const review = result.value;
    assert.equal(review.branch, "main");
    assert.equal(review.reviewRound, 1);
    assert.equal(review.baseRef, "a2b3299f8a6a8e7aef58a7806db7bb81dcab8db9");
    assert.equal(review.story, undefined);
    assert.deepEqual(
      review.comments.map((c) => [c.id, c.scope, c.path ?? "", c.startLine, c.endLine]),
      [
        ["r_b9b2b9", "review", "", 0, 0],
        ["c_cae1c3", "file", "notes.md", 0, 0],
        ["c_0a0704", "line", "src/auth.ts", 2, 2],
        ["c_353dd4", "line", "src/auth.ts", 5, 7],
      ],
      "crit's order: review-level first, then files, then each file's comments",
    );
    assert.deepEqual(
      [...review.fileStatus],
      [
        ["notes.md", "modified"],
        ["src/auth.ts", "modified"],
      ],
    );
  });

  test("an empty base_ref reads as absent, so the story falls back to HEAD", () => {
    const result = parseReview(JSON.stringify({ branch: "main", base_ref: "", files: {} }));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.equal(result.value.baseRef, undefined);
  });

  test("a missing resolved flag reads as unresolved; only true resolves", () => {
    const result = parseReview(fixtureText("review.json"));
    assert.ok(result.ok);
    const byId = new Map(result.value.comments.map((c) => [c.id, c]));
    assert.equal(byId.get("c_0a0704")?.resolved, false);
    assert.equal(byId.get("c_353dd4")?.resolved, true);
    assert.equal(byId.get("c_353dd4")?.drifted, false);
  });

  test("start_line 0 inside a file is a file-level comment even without a scope field", () => {
    const text = JSON.stringify({
      files: { "a.ts": { comments: [{ id: "c_1", start_line: 0, end_line: 0, body: "whole file" }] } },
    });
    const result = parseReview(text);
    assert.ok(result.ok);
    assert.equal(result.value.comments[0]?.scope, "file");
    assert.equal(result.value.comments[0]?.path, "a.ts");
  });

  test("replies carry id, author and body; a multi-line anchor survives", () => {
    const result = parseReview(fixtureText("review.json"));
    assert.ok(result.ok);
    const range = result.value.comments.find((c) => c.id === "c_353dd4");
    assert.deepEqual(
      range?.replies.map((r) => [r.id, r.author, r.body]),
      [["rp_8b3002", "Agent", "Session is now cleared"]],
    );
    assert.equal(range?.anchor?.split("\n").length, 3);
  });

  test("keeps the story object unparsed when present", () => {
    const result = parseReview(JSON.stringify({ review_round: 2, story: { version: 0, chapters: [] } }));
    assert.ok(result.ok);
    assert.deepEqual(result.value.story, { version: 0, chapters: [] });
  });

  test("rejects malformed JSON and mistyped fields with a reason", () => {
    const bad = parseReview("{");
    assert.equal(bad.ok, false);
    const typed = parseReview(JSON.stringify({ files: { "a.ts": { comments: [{ id: 7 }] } } }));
    assert.equal(typed.ok, false);
    if (!typed.ok) assert.match(typed.reason, /id: expected a string/);
  });
});

suite("formatComments", () => {
  test("reproduces `crit comments --all` byte for byte for the fixture", () => {
    const result = parseReview(fixtureText("review.json"));
    assert.ok(result.ok);
    assert.equal(formatComments(result.value), fixtureText("review-comments-all.txt"));
  });

  test("comments on a path outside the repository are dropped", () => {
    const comment = { id: "c_1", start_line: 1, end_line: 1, body: "x" };
    const parsed = parseReview(
      JSON.stringify({ files: { "../../etc/hosts": { comments: [comment] }, "src/a.ts": { comments: [comment] } } }),
    );
    assert.ok(parsed.ok);
    assert.deepEqual(
      parsed.value.comments.map((c) => c.path),
      ["src/a.ts"],
    );
  });
});

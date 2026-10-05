import * as assert from "node:assert/strict";
import { parseReview } from "../../src/crit/reviewFile";
import { threadLines, threadModel } from "../../src/editor/comments/threadModel";
import { fixtureText } from "../helpers/main";

suite("threadLines", () => {
  test("maps crit's 1-indexed inclusive lines to 0-indexed editor lines", () => {
    assert.deepEqual(threadLines(1, 1), { start: 0, end: 0 });
    assert.deepEqual(threadLines(5, 7), { start: 4, end: 6 });
  });

  test("never goes below line 0 and never ends before it starts", () => {
    assert.deepEqual(threadLines(0, 0), { start: 0, end: 0 });
    assert.deepEqual(threadLines(9, 3), { start: 8, end: 8 });
  });
});

suite("threadModel", () => {
  const models = () => {
    const parsed = parseReview(fixtureText("review.json"));
    assert.ok(parsed.ok);
    return parsed.value.comments.map(threadModel);
  };

  test("only line comments become threads; file- and review-level ones do not", () => {
    const [review, file, line, range] = models();
    assert.equal(review, undefined);
    assert.equal(file, undefined);
    assert.equal(line?.path, "src/auth.ts");
    assert.deepEqual(range?.lines, { start: 4, end: 6 });
  });

  test("the comment comes first, then replies, with authors and timestamps", () => {
    const line = models()[2];
    assert.deepEqual(
      line?.items.map((i) => [i.author, i.body]),
      [
        ["Reviewer", "Handle empty user names explicitly"],
        ["Agent", "Added a guard for empty names"],
      ],
    );
    assert.equal(line?.items[0]?.createdAt, "2026-09-18T17:34:16Z");
    assert.equal(line?.resolved, false);
  });

  test("resolution and labels carry over", () => {
    const range = models()[3];
    assert.equal(range?.resolved, true);
    assert.equal(range?.label, "");
    const drifted = threadModel({
      id: "c_x",
      scope: "line",
      path: "a.ts",
      startLine: 3,
      endLine: 3,
      body: "b",
      author: "",
      resolved: false,
      drifted: true,
      reviewRound: 2,
      replies: [],
    });
    assert.equal(drifted?.label, "round 2 · drifted");
    assert.equal(drifted?.items[0]?.author, "unknown");
  });
});

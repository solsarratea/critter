import * as assert from "node:assert/strict";
import { diffReviews } from "../../src/crit/reviewDiff";
import { parseReview, type ReviewFile } from "../../src/crit/reviewFile";
import { fixtureText } from "../helpers/main";

function review(text: string): ReviewFile {
  const parsed = parseReview(text);
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.reason);
  return parsed.value;
}

suite("diffReviews", () => {
  const base = () => review(fixtureText("review.json"));

  test("everything is added when there was no previous review", () => {
    const diff = diffReviews(undefined, base());
    assert.deepEqual(
      diff.added.map((c) => c.id),
      ["r_b9b2b9", "c_cae1c3", "c_0a0704", "c_353dd4"],
    );
    assert.deepEqual(diff.updated, []);
    assert.deepEqual(diff.removed, []);
  });

  test("an unchanged review yields an empty diff", () => {
    const diff = diffReviews(base(), base());
    assert.deepEqual(diff, { added: [], updated: [], removed: [] });
  });

  test("everything is removed when the file disappears", () => {
    const diff = diffReviews(base(), undefined);
    assert.equal(diff.removed.length, 4);
    assert.deepEqual(diff.added, []);
  });

  test("a new reply, a resolution or a body edit marks the comment updated", () => {
    const next = review(
      fixtureText("review.json")
        .replace('"body": "Handle empty user names explicitly"', '"body": "Handle empty names"')
        .replace('"resolved": true,', '"resolved": false,'),
    );
    const diff = diffReviews(base(), next);
    assert.deepEqual(diff.updated.map((c) => c.id).sort(), ["c_0a0704", "c_353dd4"]);
    assert.deepEqual(diff.added, []);
    assert.deepEqual(diff.removed, []);
  });

  test("ids drive identity: a removed and a new comment are reported separately", () => {
    const next = review(fixtureText("review.json").replace('"id": "c_cae1c3"', '"id": "c_new001"'));
    const diff = diffReviews(base(), next);
    assert.deepEqual(
      diff.added.map((c) => c.id),
      ["c_new001"],
    );
    assert.deepEqual(diff.removed, ["c_cae1c3"]);
  });
});

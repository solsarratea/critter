import * as assert from "node:assert/strict";
import { daemonEditRequest, editBody, locateComment } from "../../src/crit/reviewEdit";
import { parseReview } from "../../src/crit/reviewFile";
import { fixtureText } from "../helpers/main";

const review = () => {
  const parsed = parseReview(fixtureText("review.json"));
  assert.ok(parsed.ok);
  return parsed.value;
};

suite("reviewEdit", () => {
  const now = "2026-09-22T10:00:00Z";

  test("locates comments and replies and routes the daemon call for each", () => {
    const comment = locateComment(review(), "c_0a0704");
    const reply = locateComment(review(), "rp_97a966");
    const top = locateComment(review(), "r_b9b2b9");
    assert.deepEqual(comment, { kind: "comment", id: "c_0a0704", path: "src/auth.ts" });
    assert.deepEqual(reply, { kind: "reply", id: "rp_97a966", parentId: "c_0a0704", path: "src/auth.ts" });
    assert.deepEqual(top, { kind: "comment", id: "r_b9b2b9" });
    assert.equal(locateComment(review(), "c_nope"), undefined);
    assert.ok(comment && reply && top);
    assert.deepEqual(daemonEditRequest(comment, "new"), {
      method: "PUT",
      path: "/api/comment/c_0a0704?path=src%2Fauth.ts",
      body: '{"body":"new"}',
    });
    assert.equal(daemonEditRequest(reply, "x").path, "/api/comment/c_0a0704/replies/rp_97a966?path=src%2Fauth.ts");
    assert.equal(daemonEditRequest(top, "x").path, "/api/review-comment/r_b9b2b9");
  });

  test("rewrites one body and its updated_at, keeping everything else including unknown fields", () => {
    const text = fixtureText("review.json");
    const edited = editBody(text, "c_0a0704", "Handle empty names **explicitly**", now);
    assert.ok(edited.ok, edited.ok ? "" : edited.reason);
    const expected = JSON.parse(text);
    expected.files["src/auth.ts"].comments[0].body = "Handle empty names **explicitly**";
    expected.files["src/auth.ts"].comments[0].updated_at = now;
    expected.updated_at = now;
    assert.deepEqual(JSON.parse(edited.value), expected);
    assert.deepEqual(Object.keys(JSON.parse(edited.value)), Object.keys(expected), "key order kept");
    assert.ok(edited.value.endsWith("}\n"));

    const reply = editBody(text, "rp_97a966", "Guarded", now);
    assert.ok(reply.ok);
    assert.equal(JSON.parse(reply.value).files["src/auth.ts"].comments[0].replies[0].body, "Guarded");
    const top = editBody(text, "r_b9b2b9", "Fine overall", now);
    assert.ok(top.ok);
    assert.equal(JSON.parse(top.value).review_comments[0].body, "Fine overall");

    const custom = editBody(
      JSON.stringify({
        extra: { nested: true },
        files: { "a.ts": { comments: [{ id: "c_1", body: "old", flag: 7 }] } },
      }),
      "c_1",
      "new",
      now,
    );
    assert.ok(custom.ok);
    const after = JSON.parse(custom.value);
    assert.deepEqual(after.extra, { nested: true });
    assert.equal(after.files["a.ts"].comments[0].flag, 7);
  });

  test("refuses unknown ids and malformed files", () => {
    const missing = editBody(fixtureText("review.json"), "c_nope", "x", now);
    assert.ok(!missing.ok && missing.reason.includes("c_nope"));
    assert.ok(!editBody("{", "c_1", "x", now).ok);
    assert.ok(!editBody("[]", "c_1", "x", now).ok);
  });
});

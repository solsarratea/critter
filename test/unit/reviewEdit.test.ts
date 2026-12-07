import * as assert from "node:assert/strict";
import {
  daemonDeleteRequest,
  daemonEditRequest,
  daemonResolveRequest,
  deleteComment,
  editBody,
  locateComment,
  movePath,
  setResolved,
} from "../../src/crit/reviewEdit";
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
    assert.deepEqual(daemonDeleteRequest(reply), {
      method: "DELETE",
      path: "/api/comment/c_0a0704/replies/rp_97a966?path=src%2Fauth.ts",
      body: "",
    });
    assert.deepEqual(daemonResolveRequest(comment, false), {
      method: "PUT",
      path: "/api/comment/c_0a0704/resolve?path=src%2Fauth.ts",
      body: '{"resolved":false}',
    });
  });

  test("deletes a comment with its replies, or one reply, and nothing else", () => {
    const text = fixtureText("review.json");
    const withoutReply = deleteComment(text, "rp_97a966", now);
    assert.ok(withoutReply.ok);
    const expected = JSON.parse(text);
    expected.files["src/auth.ts"].comments[0].replies = [];
    expected.updated_at = now;
    assert.deepEqual(JSON.parse(withoutReply.value), expected);

    const withoutComment = deleteComment(text, "c_0a0704", now);
    assert.ok(withoutComment.ok);
    const remaining = JSON.parse(withoutComment.value).files["src/auth.ts"].comments.map((c: { id: string }) => c.id);
    assert.ok(!remaining.includes("c_0a0704"));
    assert.equal(remaining.length, JSON.parse(text).files["src/auth.ts"].comments.length - 1);
  });

  test("resolving stamps the round, un-resolving clears it, replies are refused", () => {
    const text = fixtureText("review.json");
    const resolved = setResolved(text, "c_0a0704", true, now);
    assert.ok(resolved.ok);
    const entry = JSON.parse(resolved.value).files["src/auth.ts"].comments[0];
    assert.equal(entry.resolved, true);
    assert.equal(entry.resolved_round, JSON.parse(text).review_round);
    assert.equal(entry.updated_at, now);

    const reopened = setResolved(resolved.value, "c_0a0704", false, now);
    assert.ok(reopened.ok);
    const back = JSON.parse(reopened.value).files["src/auth.ts"].comments[0];
    assert.equal(back.resolved, false);
    assert.ok(!("resolved_round" in back));

    const reply = setResolved(text, "rp_97a966", true, now);
    assert.ok(!reply.ok && reply.reason.includes("reply"));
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

  test("a rename moves the comments of a file to the new path and keeps the other files", () => {
    const comment = (id: string): object => ({ id, start_line: 1, end_line: 1, body: "x" });
    const text = JSON.stringify({
      files: {
        "old.ts": { status: "modified", comments: [comment("c_1")] },
        "other.ts": { comments: [comment("c_2")] },
      },
    });
    const moved = movePath(text, "old.ts", "src/new.ts", now);
    assert.ok(moved.ok);
    const parsed = parseReview(moved.value);
    assert.ok(parsed.ok);
    assert.deepEqual(
      parsed.value.comments.map((c) => [c.id, c.path]),
      [
        ["c_2", "other.ts"],
        ["c_1", "src/new.ts"],
      ],
    );
    assert.equal(parsed.value.fileStatus.get("src/new.ts"), "modified");

    const merged = movePath(text, "old.ts", "other.ts", now);
    assert.ok(merged.ok);
    const files = (JSON.parse(merged.value) as { files: Record<string, { comments: { id: string }[] }> }).files;
    assert.deepEqual(Object.keys(files), ["other.ts"]);
    assert.deepEqual(
      files["other.ts"]?.comments.map((c) => c.id),
      ["c_2", "c_1"],
    );
    assert.equal(movePath(text, "absent.ts", "x.ts", now).ok, false);
  });

  test("refuses unknown ids and malformed files", () => {
    const missing = editBody(fixtureText("review.json"), "c_nope", "x", now);
    assert.ok(!missing.ok && missing.reason.includes("c_nope"));
    assert.ok(!editBody("{", "c_1", "x", now).ok);
    assert.ok(!editBody("[]", "c_1", "x", now).ok);
  });
});

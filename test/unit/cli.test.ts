import * as assert from "node:assert/strict";
import * as path from "node:path";
import {
  commentArgs,
  type Exec,
  type ExecResult,
  isFailed,
  isMissingBinary,
  type Outcome,
  parseStatus,
  relativePath,
  runStatus,
} from "../../src/crit/cli";
import { statusFixture } from "../helpers/main";

suite("parseStatus", () => {
  test("optional status fields may be absent but cannot be null", () => {
    const status = JSON.parse(statusFixture("noReview"));
    for (const field of ["note", "round", "review_type", "origin"]) {
      const result = parseStatus(JSON.stringify({ ...status, [field]: null }));
      assert.equal(result.ok, false, field);
    }
  });

  test("accepts a real status with a review, daemon and session", () => {
    const result = parseStatus(statusFixture("withReview"));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    const s = result.value;
    assert.equal(s.branch, "feature/login-form");
    assert.equal(s.reviewFileExists, true);
    assert.equal(s.round, 1);
    assert.deepEqual(s.comments, { unresolved: 0, resolved: 0 });
    assert.deepEqual(s.daemon, { running: true, pid: 4242, port: 51111 });
    assert.equal(s.sessions.length, 1);
    assert.deepEqual(s.sessions[0]?.args, [], "null args read as an empty list");
    assert.equal(s.sessions[0]?.id, "a1b2c3d4e5f6");
  });

  test("accepts a real status for a repo with no review yet", () => {
    const result = parseStatus(statusFixture("noReview"));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.equal(result.value.reviewFileExists, false);
    assert.equal(result.value.round, undefined);
    assert.equal(result.value.comments, undefined);
    assert.deepEqual(result.value.daemon, { running: false });
    assert.deepEqual(result.value.sessions, []);
  });

  test("accepts the ambiguous multi-session shape with a null review file", () => {
    const result = parseStatus(statusFixture("ambiguous"));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.equal(result.value.reviewFile, null);
    assert.match(result.value.note ?? "", /--session/);
    assert.equal(result.value.sessions.length, 2);
    assert.deepEqual(result.value.sessions[1]?.args, ["crit", "--pr", "12"]);
  });

  test("rejects malformed JSON with a reason", () => {
    const result = parseStatus("{ not json");
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.reason, /not JSON/);
  });

  test("rejects a mistyped required field instead of defaulting it", () => {
    const result = parseStatus(
      JSON.stringify({
        vcs: "git",
        branch: 1,
        review_file: "x",
        review_file_exists: false,
        daemon: { running: false },
        sessions: [],
      }),
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.reason, /branch: expected a string/);
  });

  test("rejects a running daemon without pid and port", () => {
    const result = parseStatus(
      JSON.stringify({
        vcs: "git",
        branch: "",
        review_file: "x",
        review_file_exists: false,
        daemon: { running: true },
        sessions: [],
      }),
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.reason, /pid/);
  });
});

function fakeExec(behaviour: (file: string, args: readonly string[], cwd: string) => ExecResult | Error): {
  exec: Exec;
  calls: Array<{ file: string; args: readonly string[]; cwd: string }>;
} {
  const calls: Array<{ file: string; args: readonly string[]; cwd: string }> = [];
  const exec: Exec = async (file, args, options) => {
    calls.push({ file, args, cwd: options.cwd });
    const out = behaviour(file, args, options.cwd);
    if (out instanceof Error) throw out;
    return out;
  };
  return { exec, calls };
}

suite("runStatus", () => {
  test("runs `crit status --json` in the given cwd and returns the parsed status", async () => {
    const { exec, calls } = fakeExec(() => ({ code: 0, stdout: statusFixture("noReview"), stderr: "" }));
    const outcome = await runStatus({ critPath: "/opt/bin/crit", cwd: "/repo", exec });
    assert.equal(outcome.kind, "ok");
    assert.deepEqual(calls, [{ file: "/opt/bin/crit", args: ["status", "--json"], cwd: "/repo" }]);
  });

  test("reports a missing binary when spawn fails with ENOENT", async () => {
    const enoent = Object.assign(new Error("spawn crit ENOENT"), { code: "ENOENT" });
    const { exec } = fakeExec(() => enoent);
    const outcome = await runStatus({ critPath: "crit", cwd: "/repo", exec });
    assert.deepEqual(outcome, { kind: "missing-binary", critPath: "crit" });
  });

  test("reports failure with stderr on a non-zero exit", async () => {
    const { exec } = fakeExec(() => ({ code: 2, stdout: "", stderr: "not a git repository" }));
    const outcome = await runStatus({ critPath: "crit", cwd: "/repo", exec });
    assert.equal(outcome.kind, "failed");
    if (outcome.kind === "failed") assert.match(outcome.message, /code 2: not a git repository/);
  });

  test("reports failure when the output does not parse", async () => {
    const { exec } = fakeExec(() => ({ code: 0, stdout: "oops", stderr: "" }));
    const outcome = await runStatus({ critPath: "crit", cwd: "/repo", exec });
    assert.equal(outcome.kind, "failed");
  });

  test("reports other spawn errors (EACCES, timeout) as failed, not missing", async () => {
    const eacces = Object.assign(new Error("spawn crit EACCES"), { code: "EACCES" });
    const { exec } = fakeExec(() => eacces);
    const outcome = await runStatus({ critPath: "crit", cwd: "/repo", exec });
    assert.equal(outcome.kind, "failed");
  });
});

suite("commentArgs", () => {
  test("line, range, file-level and review-level comments", () => {
    assert.deepEqual(commentArgs({ body: "b", path: "src/a.ts", startLine: 4 }), ["comment", "src/a.ts:4", "b"]);
    assert.deepEqual(commentArgs({ body: "b", path: "src/a.ts", startLine: 4, endLine: 6 }), [
      "comment",
      "src/a.ts:4-6",
      "b",
    ]);
    assert.deepEqual(commentArgs({ body: "b", path: "src/a.ts" }), ["comment", "src/a.ts", "b"]);
    assert.deepEqual(commentArgs({ body: "overall" }), ["comment", "overall"]);
  });

  test("author and session go first; an empty author is omitted", () => {
    assert.deepEqual(commentArgs({ body: "b", author: "Me", session: "abc", path: "a.ts", startLine: 1 }), [
      "comment",
      "--author",
      "Me",
      "--session",
      "abc",
      "a.ts:1",
      "b",
    ]);
    assert.deepEqual(commentArgs({ body: "b", author: "" }), ["comment", "b"]);
  });

  test("the body is one argv element however awkward its content", () => {
    const body = 'use `const`\nand a "quote" with $HOME';
    assert.equal(commentArgs({ body }).at(-1), body);
  });
});

suite("relativePath", () => {
  const sep = (p: string): string => p.split("/").join(path.sep);

  test("nested files get forward slashes", () => {
    assert.equal(relativePath(sep("/repo"), sep("/repo/src/deep/a.ts")), "src/deep/a.ts");
  });

  test("files outside the folder, or the folder itself, are undefined", () => {
    assert.equal(relativePath(sep("/repo"), sep("/other/a.ts")), undefined);
    assert.equal(relativePath(sep("/repo"), sep("/repo")), undefined);
    assert.equal(relativePath(sep("/repo"), sep("/repo2/a.ts")), undefined);
  });
});

suite("commentArgs for replies", () => {
  test("reply with and without resolve, disambiguated by path", () => {
    assert.deepEqual(commentArgs({ body: "fixed", replyTo: "c_1", path: "src/a.ts" }), [
      "comment",
      "--reply-to",
      "c_1",
      "--path",
      "src/a.ts",
      "fixed",
    ]);
    assert.deepEqual(commentArgs({ body: "done", replyTo: "c_1", path: "src/a.ts", resolve: true }), [
      "comment",
      "--reply-to",
      "c_1",
      "--path",
      "src/a.ts",
      "--resolve",
      "done",
    ]);
  });

  test("a reply ignores line numbers and a review-level reply needs no path", () => {
    assert.deepEqual(commentArgs({ body: "ok", replyTo: "r_1", startLine: 3, endLine: 4 }), [
      "comment",
      "--reply-to",
      "r_1",
      "ok",
    ]);
  });
});

suite("outcome guards", () => {
  // what a command hands back at runtime: the guards see `Outcome`, not the literal's shape
  const outcome = (value: Outcome & Record<string, unknown>): Outcome => value;

  test("isFailed needs the failed kind and a string message", () => {
    assert.equal(isFailed(outcome({ kind: "failed", message: "x" })), true);
    assert.equal(isFailed(outcome({ kind: "failed" })), false);
    assert.equal(isFailed(outcome({ kind: "failed", message: 1 })), false);
    assert.equal(isFailed(outcome({ kind: "ok", message: "x" })), false);
  });

  test("isMissingBinary needs the kind and the path", () => {
    assert.equal(isMissingBinary(outcome({ kind: "missing-binary", critPath: "crit" })), true);
    assert.equal(isMissingBinary(outcome({ kind: "missing-binary" })), false);
    assert.equal(isMissingBinary(outcome({ kind: "failed", message: "x" })), false);
  });
});

import * as assert from "node:assert/strict";
import { type Exec, type ExecResult, parseStatus, runStatus } from "../../src/crit/cli";
import { statusFixture } from "../helpers/main";

suite("parseStatus", () => {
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

import * as assert from "node:assert/strict";
import type { Exec } from "../../src/crit/cli";
import { detectBase, diffHunks } from "../../src/crit/gitRepo";

/** Fake git: maps a joined argument string to stdout, anything else fails. */
function fakeGit(answers: Record<string, string>): Exec {
  return async (_file, args) => {
    const key = args.join(" ");
    return key in answers
      ? { code: 0, stdout: `${answers[key]}\n`, stderr: "" }
      : { code: 128, stdout: "", stderr: "fatal" };
  };
}
const HEAD = "rev-parse --verify HEAD";
const BRANCH = "rev-parse --abbrev-ref HEAD";
const ORIGIN = "symbolic-ref -q --short refs/remotes/origin/HEAD";

suite("detectBase", () => {
  test("merge base with origin/HEAD on a feature branch", async () => {
    const exec = fakeGit({
      [HEAD]: "h1",
      [BRANCH]: "feat",
      [ORIGIN]: "origin/main",
      "merge-base HEAD origin/main": "mb1",
    });
    assert.deepEqual(await detectBase({ exec, gitPath: "git", cwd: "/r" }), { ref: "mb1", tracksHead: false });
  });

  test("HEAD when already on the default branch, local main without a remote", async () => {
    const exec = fakeGit({ [HEAD]: "h1", [BRANCH]: "main", "rev-parse --verify -q refs/heads/main": "h1" });
    assert.deepEqual(await detectBase({ exec, gitPath: "git", cwd: "/r" }), { ref: "h1", tracksHead: true });
  });

  test("falls back to master, then to HEAD when no default branch exists", async () => {
    const master = fakeGit({
      [HEAD]: "h1",
      [BRANCH]: "feat",
      "rev-parse --verify -q refs/heads/master": "m",
      "merge-base HEAD master": "mb2",
    });
    assert.deepEqual(await detectBase({ exec: master, gitPath: "git", cwd: "/r" }), { ref: "mb2", tracksHead: false });
    const none = fakeGit({ [HEAD]: "h1", [BRANCH]: "feat" });
    assert.deepEqual(await detectBase({ exec: none, gitPath: "git", cwd: "/r" }), { ref: "h1", tracksHead: true });
  });

  test("a preferred branch overrides detection; no commits means no base", async () => {
    const exec = fakeGit({ [HEAD]: "h1", [BRANCH]: "feat", [ORIGIN]: "origin/main", "merge-base HEAD develop": "mb3" });
    assert.deepEqual(await detectBase({ exec, gitPath: "git", cwd: "/r", preferredBranch: "develop" }), {
      ref: "mb3",
      tracksHead: false,
    });
    assert.deepEqual(await detectBase({ exec: fakeGit({}), gitPath: "git", cwd: "/r" }), undefined);
  });

  test("an option-like base or preferred branch never reaches git", async () => {
    const calls: string[] = [];
    const exec: Exec = async (_file, args) => {
      calls.push(args.join(" "));
      return { code: 0, stdout: "h1\n", stderr: "" };
    };
    assert.equal(await diffHunks({ exec, gitPath: "git", cwd: "/r", base: "--output=/tmp/x" }), undefined);
    assert.equal(await diffHunks({ exec, gitPath: "git", cwd: "/r", base: "h1", head: "-x" }), undefined);
    assert.equal(calls.length, 0);
    await detectBase({ exec, gitPath: "git", cwd: "/r", preferredBranch: "--output=/tmp/x" });
    assert.ok(!calls.some((c) => c.includes("--output")), calls.join(" | "));
  });
});

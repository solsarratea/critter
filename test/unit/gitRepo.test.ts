import * as assert from "node:assert/strict";
import * as os from "node:os";
import type { Exec } from "../../src/crit/cli";
import {
  chooseDiffBase,
  createInitialCommit,
  detectBase,
  diffHunks,
  hasNoCommits,
  parseReviewScope,
  renamedPaths,
} from "../../src/crit/gitRepo";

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
    assert.deepEqual(await detectBase({ exec, gitPath: "git", cwd: "/r" }), {
      ref: "mb1",
      tracksHead: false,
      head: "h1",
    });
  });

  test("HEAD when already on the default branch, local main without a remote", async () => {
    const exec = fakeGit({ [HEAD]: "h1", [BRANCH]: "main", "rev-parse --verify -q refs/heads/main": "h1" });
    assert.deepEqual(await detectBase({ exec, gitPath: "git", cwd: "/r" }), {
      ref: "h1",
      tracksHead: true,
      head: "h1",
    });
  });

  test("falls back to master, then to HEAD when no default branch exists", async () => {
    const master = fakeGit({
      [HEAD]: "h1",
      [BRANCH]: "feat",
      "rev-parse --verify -q refs/heads/master": "m",
      "merge-base HEAD master": "mb2",
    });
    assert.deepEqual(await detectBase({ exec: master, gitPath: "git", cwd: "/r" }), {
      ref: "mb2",
      tracksHead: false,
      head: "h1",
    });
    const none = fakeGit({ [HEAD]: "h1", [BRANCH]: "feat" });
    assert.deepEqual(await detectBase({ exec: none, gitPath: "git", cwd: "/r" }), {
      ref: "h1",
      tracksHead: true,
      head: "h1",
    });
  });

  test("a preferred branch overrides detection; no commits means no base", async () => {
    const exec = fakeGit({ [HEAD]: "h1", [BRANCH]: "feat", [ORIGIN]: "origin/main", "merge-base HEAD develop": "mb3" });
    assert.deepEqual(await detectBase({ exec, gitPath: "git", cwd: "/r", preferredBranch: "develop" }), {
      ref: "mb3",
      tracksHead: false,
      head: "h1",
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

suite("createInitialCommit", () => {
  const INSIDE = "rev-parse --is-inside-work-tree";
  const EMPTY_TREE = `hash-object -w -t tree ${os.devNull}`;
  const COMMIT_TREE = "commit-tree t1 -m Initial commit";
  const UPDATE_REF = "update-ref -m commit (initial): Initial commit HEAD c1 ";

  test("only a work tree without a HEAD commit has no commits", async () => {
    assert.equal(await hasNoCommits(fakeGit({ [INSIDE]: "true" }), "git", "/r"), true);
    assert.equal(await hasNoCommits(fakeGit({ [INSIDE]: "true", [HEAD]: "h1" }), "git", "/r"), false);
    assert.equal(await hasNoCommits(fakeGit({}), "git", "/r"), false);
  });

  test("commits the empty tree and points HEAD at it, only when HEAD has no commit", async () => {
    const exec = fakeGit({ [INSIDE]: "true", [EMPTY_TREE]: "t1", [COMMIT_TREE]: "c1", [UPDATE_REF]: "" });
    assert.deepEqual(await createInitialCommit(exec, "git", "/r"), { kind: "ok", sha: "c1" });
  });

  test("leaves a repository with commits alone", async () => {
    const calls: string[] = [];
    const answers = fakeGit({ [INSIDE]: "true", [HEAD]: "h1" });
    const exec: Exec = (file, args, options) => {
      calls.push(args.join(" "));
      return answers(file, args, options);
    };
    assert.deepEqual(await createInitialCommit(exec, "git", "/r"), { kind: "has-commits" });
    assert.ok(!calls.some((c) => c.startsWith("commit-tree") || c.startsWith("update-ref")), calls.join(" | "));
  });

  test("a git failure comes back as a message", async () => {
    const noTree = await createInitialCommit(fakeGit({ [INSIDE]: "true" }), "git", "/r");
    assert.deepEqual(noTree, { kind: "failed", message: "git hash-object failed: fatal" });
    const noCommit = await createInitialCommit(fakeGit({ [INSIDE]: "true", [EMPTY_TREE]: "t1" }), "git", "/r");
    assert.deepEqual(noCommit, { kind: "failed", message: "git commit-tree failed: fatal" });
  });
});

suite("renamedPaths", () => {
  const DIFF = "diff -M -z --name-status --diff-filter=R --no-ext-diff --relative h1 --";

  test("reads git's NUL-separated rename records; a failure or an option-like base gives none", async () => {
    const exec = fakeGit({ [DIFF]: "R100\0old.ts\0src/new name.ts\0R087\0a.ts\0b.ts\0" });
    assert.deepEqual(await renamedPaths(exec, "git", "/r", "h1"), [
      { from: "old.ts", to: "src/new name.ts" },
      { from: "a.ts", to: "b.ts" },
    ]);
    assert.deepEqual(await renamedPaths(fakeGit({}), "git", "/r", "h1"), []);
    assert.deepEqual(await renamedPaths(exec, "git", "/r", "--output=/tmp/x"), []);
  });
});

suite("chooseDiffBase", () => {
  const onMain = { ref: "h1", tracksHead: true, head: "h1" };
  const onFeature = { ref: "mb1", tracksHead: false, head: "h2" };

  test("the uncommitted scope diffs against HEAD on every branch, whatever the review says", () => {
    assert.equal(chooseDiffBase("uncommitted", "r1", onMain), "h1");
    assert.equal(chooseDiffBase("uncommitted", "r1", onFeature), "h2");
    assert.equal(chooseDiffBase("uncommitted", undefined, onFeature), "h2");
    assert.equal(chooseDiffBase("uncommitted", "r1", undefined), undefined);
  });

  test("the branch scope takes the review's base on a feature branch and HEAD on the default branch", () => {
    assert.equal(chooseDiffBase("branch", "r1", onFeature), "r1");
    assert.equal(chooseDiffBase("branch", "", onFeature), "mb1");
    assert.equal(chooseDiffBase("branch", undefined, onFeature), "mb1");
    assert.equal(chooseDiffBase("branch", "r1", onMain), "h1");
    assert.equal(chooseDiffBase("branch", "r1", undefined), "r1");
    assert.equal(chooseDiffBase("branch", undefined, undefined), undefined);
  });

  test("an unknown scope setting falls back to uncommitted", () => {
    assert.equal(parseReviewScope("branch"), "branch");
    assert.equal(parseReviewScope("uncommitted"), "uncommitted");
    assert.equal(parseReviewScope("head"), "uncommitted");
    assert.equal(parseReviewScope(undefined), "uncommitted");
  });
});

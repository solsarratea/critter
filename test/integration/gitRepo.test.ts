import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { nodeExec } from "../../src/crit/cli";
import {
  createInitialCommit,
  detectBase,
  diffHunks,
  hasNoCommits,
  headSha,
  renamedPaths,
} from "../../src/crit/gitRepo";
import { lines, type TempRepo, tempRepo } from "../helpers/gitFixture";

// The git functions against a real git and a real repository: no editor, no crit.
suite("git repository, real git", function () {
  this.timeout(20_000);
  let repo: TempRepo;
  setup(() => {
    repo = tempRepo();
  });
  teardown(() => repo.dispose());

  test("the fixture is its own repository and leaves no folder after dispose", () => {
    // git prints forward slashes and the long name on Windows
    const top = fs.realpathSync.native(path.resolve(repo.git("rev-parse", "--show-toplevel")));
    assert.equal(top, fs.realpathSync.native(repo.dir));
    assert.equal(repo.git("config", "--get", "--default", "none", "user.name"), "none", "no user config leaks in");
    const scratch = path.dirname(repo.dir);
    const other = tempRepo();
    other.dispose();
    assert.equal(fs.existsSync(path.dirname(other.dir)), false);
    assert.equal(fs.existsSync(scratch), true);
  });

  test("a repository with no commits gets an empty initial commit and keeps its files", async () => {
    repo.write("a.txt", "one\n");
    assert.equal(await hasNoCommits(nodeExec, "git", repo.dir), true);
    assert.equal(await detectBase({ exec: nodeExec, gitPath: "git", cwd: repo.dir }), undefined);

    const outcome = await createInitialCommit(nodeExec, "git", repo.dir);
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.equal(await headSha(nodeExec, "git", repo.dir), outcome.sha);
    assert.equal(await hasNoCommits(nodeExec, "git", repo.dir), false);
    assert.equal(fs.readFileSync(path.join(repo.dir, "a.txt"), "utf8"), "one\n");
    assert.deepEqual(await createInitialCommit(nodeExec, "git", repo.dir), { kind: "has-commits" });
  });

  test("the base is HEAD on the default branch and the merge base on a feature branch", async () => {
    repo.write("a.txt", lines(1, 20));
    const first = repo.commit("base");
    assert.deepEqual(await detectBase({ exec: nodeExec, gitPath: "git", cwd: repo.dir }), {
      ref: first,
      tracksHead: true,
      head: first,
    });

    repo.git("checkout", "-q", "-b", "feature");
    repo.write("b.txt", "new\n");
    const second = repo.commit("on the feature branch");
    assert.deepEqual(await detectBase({ exec: nodeExec, gitPath: "git", cwd: repo.dir }), {
      ref: first,
      tracksHead: false,
      head: second,
    });
  });

  test("the hunks give the changed lines, an untracked file and a staged rename", async () => {
    repo.write("a.txt", lines(1, 20));
    repo.write("old.txt", lines(1, 8));
    const base = repo.commit("base");
    repo.write("a.txt", lines(1, 20).replace("line 2\n", "LINE 2\n").replace("line 15\n", "LINE 15\n"));
    repo.write("notes.md", "one\ntwo\n");
    repo.git("mv", "old.txt", "new.txt");

    const hunks = (await diffHunks({ exec: nodeExec, gitPath: "git", cwd: repo.dir, base })) ?? [];
    assert.deepEqual(
      hunks.filter((h) => h.path === "a.txt").map((h) => [h.changeStart, h.changeLength, h.status]),
      [
        [2, 1, "modified"],
        [15, 1, "modified"],
      ],
    );
    assert.deepEqual(
      hunks.filter((h) => h.path === "notes.md").map((h) => [h.newStart, h.newLength, h.status]),
      [[1, 2, "added"]],
    );
    assert.deepEqual(await renamedPaths(nodeExec, "git", repo.dir, base), [{ from: "old.txt", to: "new.txt" }]);
  });
});

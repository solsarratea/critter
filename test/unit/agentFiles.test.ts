import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AGENT_DIR, agentFileDir, agentFilePath } from "../../src/crit/agentFiles";

suite("agentFiles", () => {
  let repo = "";
  setup(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "crit-agent-files-"));
    execFileSync("git", ["init", "-q"], { cwd: repo });
  });
  teardown(() => fs.rmSync(repo, { recursive: true, force: true }));

  test("creates the exchange folder inside the repo, git-ignored, and clears stale files", () => {
    const dir = agentFileDir(repo, "story", ["old.json"]);
    fs.writeFileSync(path.join(dir, "old.json"), "x");
    assert.equal(dir, path.join(repo, ".crit", "agent", "story"));
    assert.equal(fs.readFileSync(path.join(repo, ".crit", "agent", ".gitignore"), "utf8"), "*\n");
    fs.writeFileSync(path.join(dir, "prep.txt"), "hunks");
    const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], {
      cwd: repo,
      encoding: "utf8",
    });
    assert.equal(untracked.trim(), "", "nothing under .crit/agent is visible to git");
    agentFileDir(repo, "story", ["old.json"]);
    assert.ok(!fs.existsSync(path.join(dir, "old.json")), "stale file removed on reuse");
    assert.ok(fs.existsSync(path.join(dir, "prep.txt")), "other files kept");
  });

  test("agent-facing paths are repo-relative with forward slashes", () => {
    assert.equal(AGENT_DIR, ".crit/agent");
    assert.equal(agentFilePath("story", "guide.md"), ".crit/agent/story/guide.md");
  });
});

import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AGENT_DIR, agentFileDir, agentFilePath, writeAgentFile, writeAgentPrompt } from "../../src/crit/agentFiles";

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

  test("a prompt is written under the exchange folder and day-old ones are pruned", () => {
    const now = Date.now();
    const first = writeAgentPrompt(repo, "body $(touch x)", now);
    const secondAtSameTime = writeAgentPrompt(repo, "independent", now);
    assert.notEqual(first, secondAtSameTime);
    const unrelated = path.join(repo, path.dirname(first), "notes.md");
    fs.writeFileSync(unrelated, "keep");
    assert.equal(fs.readFileSync(path.join(repo, first), "utf8"), "body $(touch x)");
    const later = now + 25 * 60 * 60 * 1000;
    const second = writeAgentPrompt(repo, "next", later);
    assert.ok(!fs.existsSync(path.join(repo, first)), "old prompt pruned");
    assert.ok(fs.existsSync(path.join(repo, second)));
    assert.equal(fs.readFileSync(unrelated, "utf8"), "keep");
  });

  test("an old folder among the prompts does not stop a hand-off", () => {
    const now = Date.now();
    const folder = path.join(repo, ".crit/agent/prompt/committed");
    fs.mkdirSync(folder, { recursive: true });
    const written = writeAgentPrompt(repo, "body", now + 25 * 60 * 60 * 1000);
    assert.equal(fs.readFileSync(path.join(repo, written), "utf8"), "body");
    assert.ok(fs.existsSync(folder));
  });

  test("a symlinked exchange folder or file is never written through", () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "crit-agent-outside-"));
    try {
      fs.symlinkSync(outside, path.join(repo, ".crit"));
      assert.throws(() => agentFileDir(repo, "story"), /symbolic link/);
      assert.deepEqual(fs.readdirSync(outside), [], "nothing created through the link");
      fs.unlinkSync(path.join(repo, ".crit"));

      const dir = agentFileDir(repo, "story");
      const target = path.join(outside, "victim.txt");
      fs.writeFileSync(target, "keep");
      fs.symlinkSync(target, path.join(dir, "guide.md"));
      writeAgentFile(dir, "guide.md", "guide");
      assert.equal(fs.readFileSync(target, "utf8"), "keep", "the link's target is untouched");
      assert.equal(fs.readFileSync(path.join(dir, "guide.md"), "utf8"), "guide");
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});

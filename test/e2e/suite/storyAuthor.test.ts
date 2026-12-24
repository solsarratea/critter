import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, ingestStory, waitFor } from "../../helpers/main";
import {
  agentTerminals,
  api,
  clearComments,
  config,
  crit,
  waitForStory,
  waitForStoryPreview,
  workspace,
} from "../helpers";

suite("Step 17: Open Story authors a story when there is none", () => {
  let scratch = "";

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    this.timeout(30_000);
    fs.writeFileSync(path.join(workspace(), "author.txt"), "one\ntwo\n");
    execFileSync("git", ["-c", "user.email=r@example.com", "-c", "user.name=Reviewer", "add", "-A"], {
      cwd: workspace(),
    });
    execFileSync(
      "git",
      ["-c", "user.email=r@example.com", "-c", "user.name=Reviewer", "commit", "-qm", "author base"],
      { cwd: workspace() },
    );
    fs.writeFileSync(path.join(workspace(), "author.txt"), "one\nTWO\n");
    await config().update("agentExecutable", "echo", vscode.ConfigurationTarget.Global);
    await crit("comment", "--clear");
    await vscode.commands.executeCommand("crit.loadComments");
  });
  suiteTeardown(async () => {
    if (!critOnPath()) return; // the setup skipped, so there is nothing to clean up
    await config().update("agentExecutable", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    for (const terminal of agentTerminals()) terminal.dispose();
    await crit("stop").catch(() => "");
    await clearComments();
    if (scratch !== "") fs.rmSync(scratch, { recursive: true, force: true });
  });

  test("without a story it prepares crit's guide and prep files and hands the agent an authoring prompt", async () => {
    const outcome = await api().openStory({ author: true });
    assert.equal(outcome.kind, "authoring", JSON.stringify(outcome));
    assert.match(outcome.prompt ?? "", /crit story --story-file .* --no-open/);
    const dir = path.dirname(outcome.storyPath ?? "");
    assert.equal(
      dir,
      path.join(workspace(), ".crit", "agent", "story"),
      "files live in the repo's agent exchange folder",
    );
    assert.ok(fs.existsSync(path.join(dir, "prep.txt")), "prep file written");
    assert.ok(fs.existsSync(path.join(dir, "guide.md")), "guide written");
    assert.match(outcome.prompt ?? "", /Read \.crit\/agent\/story\/guide\.md/, "repo-relative paths in the prompt");
    const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], {
      cwd: workspace(),
      encoding: "utf8",
    });
    assert.ok(!untracked.includes(".crit/agent"), "git ignores the exchange folder");
    await waitFor(() => agentTerminals().length === 1, 3000, "agent terminal");
  });

  test("when the story lands the preview opens by itself", async () => {
    scratch = await ingestStory(workspace(), ["author.txt"], "Authored story");
    await waitForStory("Authored story");
    await waitForStoryPreview();
  });

  test("a failed agent launch leaves the existing story intact", async function () {
    this.timeout(20000);
    await config().update(
      "agentExecutable",
      path.join(workspace(), "missing-agent"),
      vscode.ConfigurationTarget.Global,
    );
    const result = await api().updateStory({ confirm: false });
    assert.equal(result.kind, "failed");
    if (result.kind === "failed") assert.match(result.message, /cannot find the agent program/);
    await vscode.commands.executeCommand("crit.loadComments");
    assert.equal(api().resolvedStory()?.story.prologue.title, "Authored story");
  });
});

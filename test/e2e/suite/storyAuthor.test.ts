import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, extensionId, ingestStory, runCrit, waitFor } from "../../helpers/main";

type CritApi = {
  threads(): ReadonlyArray<{ id: string }>;
  storySnapshot(): readonly string[];
  openStory(options?: { author?: boolean }): Promise<{ kind: string; commandLine?: string; storyPath?: string }>;
};

suite("Step 17: Open Story authors a story when there is none", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);
  const api = (): CritApi => vscode.extensions.getExtension(extensionId())?.exports as CritApi;
  const agentTerminals = (): vscode.Terminal[] => vscode.window.terminals.filter((t) => t.name === "crit agent");
  const config = () => vscode.workspace.getConfiguration("crit");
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
    await config().update("agentCommand", "echo", vscode.ConfigurationTarget.Global);
    await crit("comment", "--clear");
    await vscode.commands.executeCommand("crit.loadComments");
  });
  suiteTeardown(async () => {
    await config().update("agentCommand", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    for (const terminal of agentTerminals()) terminal.dispose();
    await crit("stop").catch(() => "");
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
    if (scratch !== "") fs.rmSync(scratch, { recursive: true, force: true });
  });

  test("without a story it prepares crit's guide and prep files and hands the agent an authoring prompt", async () => {
    const outcome = await api().openStory({ author: true });
    assert.equal(outcome.kind, "authoring", JSON.stringify(outcome));
    assert.ok(outcome.commandLine?.startsWith("echo '"));
    assert.match(outcome.commandLine ?? "", /crit story --story-file .* --no-open/);
    const dir = path.dirname(outcome.storyPath ?? "");
    assert.equal(
      dir,
      path.join(workspace(), ".crit", "agent", "story"),
      "files live in the repo's agent exchange folder",
    );
    assert.ok(fs.existsSync(path.join(dir, "prep.txt")), "prep file written");
    assert.ok(fs.existsSync(path.join(dir, "guide.md")), "guide written");
    assert.match(
      outcome.commandLine ?? "",
      /Read \.crit\/agent\/story\/guide\.md/,
      "repo-relative paths in the prompt",
    );
    const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], {
      cwd: workspace(),
      encoding: "utf8",
    });
    assert.ok(!untracked.includes(".crit/agent"), "git ignores the exchange folder");
    await waitFor(() => agentTerminals().length === 1, 3000, "agent terminal");
  });

  test("when the story lands the preview opens by itself", async () => {
    scratch = await ingestStory(workspace(), ["author.txt"], "Authored story");
    await waitFor(() => api().storySnapshot().length > 0, 8000, "story resolved");
    await waitFor(
      () => vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label.includes("story.md"))),
      5000,
      "preview opened after authoring",
    );
  });
});

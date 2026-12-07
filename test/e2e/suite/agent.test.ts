import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, waitFor } from "../../helpers/main";
import { agentTerminals, api, clearComments, config, crit, git, workspace } from "../helpers";

const STAYS_OPEN = "sh -c cat";

suite("Step 9: address comments with an agent", () => {
  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "agent.ts"), "var z = 0;\n");
    await config().update("agentCommand", STAYS_OPEN, vscode.ConfigurationTarget.Global);
    await config().update("agentName", "Test Agent", vscode.ConfigurationTarget.Global);
  });
  suiteTeardown(async () => {
    await config().update("agentCommand", undefined, vscode.ConfigurationTarget.Global);
    await config().update("agentName", undefined, vscode.ConfigurationTarget.Global);
    for (const terminal of agentTerminals()) terminal.dispose();
  });
  teardown(async () => {
    await clearComments();
  });

  test("with no unresolved comments nothing is run", async () => {
    const outcome = await api().addressComments();
    assert.equal(outcome.kind, "no-comments");
    assert.equal(agentTerminals().length, 0);
  });

  test("hands every unresolved comment to the agent command in a terminal", async () => {
    await crit("comment", "--author", "Reviewer", "agent.ts:1", "Use const");
    await crit("comment", "--author", "Reviewer", "Overall: add tests");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const outcome = await api().addressComments();
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    assert.equal(outcome.ids?.length, 2);
    assert.equal(outcome.agentCommand, STAYS_OPEN);
    assert.match(outcome.prompt ?? "", /agent\.ts:1\): Use const/);
    assert.match(outcome.prompt ?? "", /--author 'Test Agent'/);
    await waitFor(() => agentTerminals().length === 1, 3000, "agent terminal");
    const promptDir = path.join(workspace(), ".crit", "agent", "prompt");
    const written = fs.readdirSync(promptDir).map((f) => fs.readFileSync(path.join(promptDir, f), "utf8"));
    assert.ok(written.includes(outcome.prompt ?? ""), "the prompt reaches the agent through a file, not the terminal");
    const first = agentTerminals()[0];
    const options = first?.creationOptions as vscode.TerminalOptions | undefined;
    assert.equal(options?.env?.CRIT_PLAN_REVIEW, "off", "the plan hook of crit stays out of the browser");
    const second = await api().addressComments();
    assert.equal(second.kind, "ok", JSON.stringify(second));
    if (second.kind !== "ok") return;
    assert.equal(second.round, 2);
    assert.match(second.prompt, /^Round 2 of crit review comments/);
    assert.match(second.prompt, /Still open from the last round, no reply from you yet:/);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(agentTerminals().length, 1, "a second run continues in the same terminal");
    assert.equal(agentTerminals()[0], first);
  });

  test("after the agent ended, the next hand-off starts a new agent at round 1 in the same terminal", async function () {
    for (const terminal of agentTerminals()) terminal.dispose();
    await waitFor(() => agentTerminals().length === 0, 3000, "no agent terminal");
    await config().update("agentCommand", "echo", vscode.ConfigurationTarget.Global);
    const ended = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 10_000);
      const subscription = vscode.window.onDidEndTerminalShellExecution(({ terminal }) => {
        if (terminal.name !== "crit agent") return;
        clearTimeout(timer);
        subscription.dispose();
        resolve(true);
      });
    });
    try {
      await crit("comment", "--author", "Reviewer", "agent.ts:1", "Use const");
      await waitFor(() => api().threads().length === 1, 3000, "thread");
      const first = await api().addressComments();
      assert.equal(first.kind, "ok", JSON.stringify(first));
      if (!(await ended)) this.skip();
      await new Promise((resolve) => setTimeout(resolve, 200));
      const second = await api().addressComments();
      assert.equal(second.kind, "ok", JSON.stringify(second));
      if (second.kind !== "ok") return;
      assert.equal(second.round, 1);
      assert.match(second.prompt, /^Address the unresolved crit review comments/);
      assert.equal(agentTerminals().length, 1, "the new agent starts in the terminal that is already open");
    } finally {
      await config().update("agentCommand", STAYS_OPEN, vscode.ConfigurationTarget.Global);
    }
  });

  test("open comments on a deleted file are resolved and do not block the hand-off", async () => {
    const doomed = path.join(workspace(), "doomed.ts");
    fs.writeFileSync(doomed, "var gone = 0;\n");
    await crit("comment", "--author", "Reviewer", "doomed.ts:1", "Delete this file");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    fs.rmSync(doomed);
    const outcome = await api().addressComments();
    assert.equal(outcome.kind, "no-comments", JSON.stringify(outcome));
    const status = JSON.parse(await crit("status", "--json")) as { comments?: unknown };
    assert.deepEqual(status.comments, { resolved: 1, unresolved: 0 });
  });

  test("the comments of a file that git shows as renamed follow it at the hand-off", async () => {
    fs.writeFileSync(path.join(workspace(), "before.ts"), "var kept = 0;\nvar more = 1;\nvar last = 2;\n");
    git("add", "before.ts");
    git("commit", "-qm", "rename base");
    await vscode.commands.executeCommand("crit.loadComments");
    await crit("comment", "--author", "Reviewer", "before.ts:1", "Use const");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    git("mv", "before.ts", "after.ts");
    const outcome = await api().addressComments();
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.match(outcome.prompt, /\(after\.ts:1\): Use const/);
    await waitFor(() => api().threads()[0]?.path === "after.ts", 3000, "thread on the new path");
    assert.equal(api().threads().length, 1);
  });

  test("a single comment can be handed over by id", async () => {
    await crit("comment", "--author", "Reviewer", "agent.ts:1", "Rename z");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    const outcome = await api().addressComments(id);
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.deepEqual(outcome.ids, [id]);
    assert.match(outcome.prompt, /Address this crit review comment/);
  });
});

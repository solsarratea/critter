import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, extensionId, runCrit, waitFor } from "../../helpers/main";

type CritApi = {
  threads(): ReadonlyArray<{ id: string }>;
  addressComments(commentId?: string): Promise<{ kind: string; commandLine?: string; ids?: string[] }>;
};

suite("Step 9: address comments with an agent", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);
  const api = (): CritApi => vscode.extensions.getExtension(extensionId())?.exports as CritApi;
  const agentTerminals = (): vscode.Terminal[] => vscode.window.terminals.filter((t) => t.name === "crit agent");
  const config = () => vscode.workspace.getConfiguration("crit");

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "agent.ts"), "var z = 0;\n");
    await config().update("agentCommand", "echo", vscode.ConfigurationTarget.Global);
    await config().update("agentName", "Test Agent", vscode.ConfigurationTarget.Global);
  });
  suiteTeardown(async () => {
    await config().update("agentCommand", undefined, vscode.ConfigurationTarget.Global);
    await config().update("agentName", undefined, vscode.ConfigurationTarget.Global);
    for (const terminal of agentTerminals()) terminal.dispose();
  });
  teardown(async () => {
    await crit("comment", "--clear");
    await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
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
    assert.ok(outcome.commandLine?.startsWith("echo '"), "agent command first, prompt quoted");
    assert.match(outcome.commandLine ?? "", /agent\.ts:1\): Use const/);
    assert.match(
      outcome.commandLine ?? "",
      /--author '\\''Test Agent'\\''/,
      "single quotes inside the prompt are escaped",
    );
    await waitFor(() => agentTerminals().length === 1, 3000, "agent terminal");
    await api().addressComments();
    await waitFor(() => agentTerminals().length === 2, 3000, "a second run gets its own terminal");
  });

  test("a single comment can be handed over by id", async () => {
    await crit("comment", "--author", "Reviewer", "agent.ts:1", "Rename z");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    const outcome = await api().addressComments(id);
    assert.deepEqual(outcome.ids, [id]);
    assert.match(outcome.commandLine ?? "", /Address this crit review comment/);
  });
});

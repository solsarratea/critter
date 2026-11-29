import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, config, git, workspace } from "../helpers";

suite("Step 23: changes view", () => {
  const entry = (): string | undefined =>
    api()
      .changesSnapshot()
      .find((l) => l.startsWith("changes.txt "));

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(
      path.join(workspace(), "changes.txt"),
      Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
        .join("\n")
        .concat("\n"),
    );
    git("add", "-A");
    git("commit", "-qm", "changes base");
    fs.writeFileSync(
      path.join(workspace(), "changes.txt"),
      fs.readFileSync(path.join(workspace(), "changes.txt"), "utf8").replace("line 2\n", "LINE 2\n"),
    );
    await vscode.commands.executeCommand("crit.loadComments");
    await api().refreshChanges();
  });
  suiteTeardown(async () => {
    await config().update("reviewScope", undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  test("lists the changed file against the base", async () => {
    await waitFor(() => entry() !== undefined, 5000, "changes listed");
    assert.equal(entry(), "changes.txt (modified · 1 hunk)");
  });

  test("next and previous change step through the hunks of the open file", async () => {
    const file = path.join(workspace(), "changes.txt");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("line 15\n", "LINE 15\n"));
    await api().refreshChanges();
    await waitFor(() => entry() === "changes.txt (modified · 2 hunks)", 5000, "two hunks");
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(0, 0, 0, 0) });

    const first = await api().walkChanges(1);
    assert.equal(first.kind, "ok", JSON.stringify(first));
    if (first.kind !== "ok") return;
    assert.equal(first.breadcrumb.startsWith("changes.txt · hunk 1/2"), true, first.breadcrumb);
    assert.equal(vscode.window.activeTextEditor?.selection.start.line, 1);

    const second = await api().walkChanges(1);
    assert.equal(second.kind, "ok", JSON.stringify(second));
    assert.equal(vscode.window.activeTextEditor?.selection.start.line, 14);

    const back = await api().walkChanges(-1);
    assert.equal(back.kind, "ok", JSON.stringify(back));
    assert.equal(vscode.window.activeTextEditor?.selection.start.line, 1);
  });

  test("a save refreshes the list", async () => {
    const uri = vscode.Uri.file(path.join(workspace(), "changes.txt"));
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit((b) => b.replace(new vscode.Range(18, 0, 18, 7), "LINE 19"));
    await document.save();
    await waitFor(() => entry() === "changes.txt (modified · 2 hunks)", 5000, "two hunks after the save");
  });

  test("Open Diff on a listed file opens the diff editor", async () => {
    const outcome = await api().openDiff(vscode.Uri.file(path.join(workspace(), "changes.txt")));
    assert.equal(outcome.kind, "ok");
  });

  test("a commit clears the committed changes without running a command", async () => {
    git("add", "-A");
    git("commit", "-qm", "changes committed");
    await waitFor(() => entry() === undefined, 8000, "committed file leaves the list");
  });

  test("on a feature branch the branch scope keeps committed changes, the default scope drops them", async function () {
    this.timeout(30_000);
    const branch = git("rev-parse", "--abbrev-ref", "HEAD").trim();
    git("checkout", "-qb", "scope-feature");
    try {
      fs.writeFileSync(
        path.join(workspace(), "changes.txt"),
        fs.readFileSync(path.join(workspace(), "changes.txt"), "utf8").replace("line 5\n", "LINE 5\n"),
      );
      git("add", "-A");
      git("commit", "-qm", "committed on the feature branch");
      await api().refreshChanges();
      await waitFor(() => entry() === undefined, 8000, "the default scope shows only uncommitted work");
      await config().update("reviewScope", "branch", vscode.ConfigurationTarget.Global);
      await waitFor(() => entry() === "changes.txt (modified · 1 hunk)", 8000, "the branch scope lists the commit");
      await config().update("reviewScope", undefined, vscode.ConfigurationTarget.Global);
      await waitFor(() => entry() === undefined, 8000, "back to the default scope");
    } finally {
      git("checkout", "-q", branch);
    }
  });
});

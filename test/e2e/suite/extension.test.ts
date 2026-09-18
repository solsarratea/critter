import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { extensionId, waitFor } from "../../helpers/main";

const EXTENSION_ID = extensionId();

suite("Step 0: extension loads in VSCodium", () => {
  test("activates from the workspaceContains:.git trigger without manual activation", async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} is installed in the test host`);
    await waitFor(() => extension.isActive, 10_000, "activation by workspaceContains:.git");
  });

  test("contributes the Crit: Show Status command", async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes("crit.showStatus"), "crit.showStatus is registered");
  });

  test("reports the editor it ran in", () => {
    console.log(`editor: ${vscode.env.appName} ${vscode.version} on ${process.platform}`);
    assert.match(vscode.env.appName, /VSCodium/);
  });
});

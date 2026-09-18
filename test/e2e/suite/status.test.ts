import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { critOnPath } from "../../helpers/main";

/** The command's public return contract, restated here so the test does not reach into src. */
type ShowStatusOutcome =
  | { kind: "ok"; status: { vcs: string; reviewFileExists: boolean; daemon: { running: boolean } } }
  | { kind: "missing-binary"; critPath: string }
  | { kind: "failed"; message: string }
  | { kind: "no-folder" }
  | { kind: "untrusted" };

suite("Step 1: find crit and report status", () => {
  const config = () => vscode.workspace.getConfiguration("crit");

  teardown(async () => {
    // The e2e profile is throwaway, but keep tests independent of each other.
    await config().update("path", undefined, vscode.ConfigurationTarget.Global);
  });

  test("crit.path defaults to `crit`", () => {
    assert.equal(config().get<string>("path"), "crit");
  });

  test("Crit: Show Status reports the temp repo (no review yet) when crit is installed", async function () {
    if (!critOnPath()) {
      this.skip(); // reported as skipped, never as passed
    }
    const outcome = await vscode.commands.executeCommand<ShowStatusOutcome>("crit.showStatus");
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind === "ok") {
      assert.equal(outcome.status.vcs, "git");
      assert.equal(outcome.status.reviewFileExists, false);
      assert.deepEqual(outcome.status.daemon, { running: false });
    }
  });

  test("a wrong crit.path reports missing-binary instead of throwing", async () => {
    await config().update("path", "/definitely/not/crit", vscode.ConfigurationTarget.Global);
    const outcome = await vscode.commands.executeCommand<ShowStatusOutcome>("crit.showStatus");
    assert.deepEqual(outcome, { kind: "missing-binary", critPath: "/definitely/not/crit" });
  });
});

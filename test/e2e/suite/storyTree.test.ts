import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import { api, storyFixture, workspace } from "../helpers";

suite("Step 14: story tree", () => {
  storyFixture("chapter", "Tree story");

  test("the tree lists when the story was written, the prologue, and the chapter with its hunks", () => {
    const snapshot = api().storySnapshot();
    assert.match(snapshot[0] ?? "", /^Written .+ at [0-9a-f]{7}$/, "a story that matches the diff is only dated");
    assert.equal(snapshot[1], "prologue: Tree story");
    assert.ok(snapshot.includes("1. Edits (2 hunks, 0 open)"), snapshot.join("\n"));
    assert.ok(snapshot.includes("  chapter.txt:1") && snapshot.includes("  chapter.txt:9"), snapshot.join("\n"));
  });

  test("revealing a hunk opens the file at its working-tree line", async () => {
    const uri = vscode.Uri.file(path.join(workspace(), "chapter.txt"));
    await vscode.commands.executeCommand("crit.revealHunk", uri, 9, 4);
    const editor = vscode.window.activeTextEditor;
    assert.equal(editor?.document.uri.fsPath, uri.fsPath);
    assert.equal(editor?.selection.start.line, 8);
  });
});

import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, clearComments, crit, workspace } from "../helpers";

suite("Step 5: add a comment from the editor", () => {
  const body = 'Use `const` here\nand drop the "var"';

  suiteSetup(function () {
    if (!critOnPath()) this.skip();
    fs.mkdirSync(path.join(workspace(), "src"), { recursive: true });
    fs.writeFileSync(path.join(workspace(), "src", "add.ts"), "var a = 1;\nvar b = 2;\nvar c = 3;\n");
  });
  teardown(async () => {
    await clearComments();
  });

  test("a range comment is written through crit with the same lines and body", async () => {
    const uri = vscode.Uri.file(path.join(workspace(), "src", "add.ts"));
    const outcome = await api().addComment(uri, new vscode.Range(0, 0, 1, 0), body);
    assert.deepEqual(outcome, { kind: "ok", path: "src/add.ts", startLine: 1, endLine: 2 });

    const listed: unknown = JSON.parse(await crit("comments", "--json"));
    assert.ok(Array.isArray(listed));
    assert.deepEqual(
      listed.map((c: { path?: string; start_line?: number; end_line?: number; body?: string }) => [
        c.path,
        c.start_line,
        c.end_line,
        c.body,
      ]),
      [["src/add.ts", 1, 2, body]],
    );
    await waitFor(() => api().threads().length === 1, 3000, "thread from the watcher");
    assert.deepEqual(
      api()
        .threads()
        .map((t) => [t.path, t.startLine, t.endLine]),
      [["src/add.ts", 1, 2]],
    );
  });

  test("no placeholder stays after the write ends, also with two on the same lines", async () => {
    const uri = vscode.Uri.file(path.join(workspace(), "src", "add.ts"));
    const placeholder = (): { uri: vscode.Uri; range: vscode.Range; comments: unknown[]; disposed: boolean } => {
      const thread = { uri, range: new vscode.Range(2, 0, 2, 0), comments: [], disposed: false, dispose: () => {} };
      thread.dispose = () => {
        thread.disposed = true;
      };
      return thread;
    };
    const first = placeholder();
    const second = placeholder();
    const outcomes = await Promise.all([
      vscode.commands.executeCommand<{ kind: string }>("crit.createComment", { thread: first, text: "one" }),
      vscode.commands.executeCommand<{ kind: string }>("crit.createComment", { thread: second, text: "two" }),
    ]);
    assert.deepEqual(
      outcomes.map((o) => o.kind),
      ["ok", "ok"],
      JSON.stringify(outcomes),
    );
    assert.deepEqual([first.disposed, second.disposed], [true, true]);
    await waitFor(() => api().threads().length === 2, 3000, "both threads from the watcher");
  });

  test("a file outside the workspace is refused without calling crit", async () => {
    const outcome = await api().addComment(
      vscode.Uri.file(path.join(path.dirname(workspace()), "elsewhere.ts")),
      new vscode.Range(0, 0, 0, 0),
      "x",
    );
    assert.equal(outcome.kind, "outside-workspace");
    assert.equal(await crit("comments", "--json").then((t) => JSON.parse(t).length), 0);
  });
});

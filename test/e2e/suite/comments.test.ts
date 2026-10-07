import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath } from "../../helpers/main";
import { crit, workspace } from "../helpers";

type LoadCommentsOutcome =
  | {
      kind: "ok";
      threads: ReadonlyArray<{
        id: string;
        path: string;
        startLine: number;
        endLine: number;
        resolved: boolean;
        items: number;
      }>;
    }
  | { kind: "no-review" | "failed" | "missing-binary" | "no-folder" | "untrusted" };

suite("Step 3: show comments in the gutter", () => {
  suiteSetup(function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "app.ts"), "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n");
  });
  teardown(async () => {
    await crit("comment", "--clear");
  });

  test("creates one thread per line comment with the right lines, replies and resolution", async () => {
    await crit("comment", "--author", "Reviewer", "app.ts:2-3", "Merge these");
    await crit("comment", "--author", "Reviewer", "app.ts:4", "Rename d");
    await crit("comment", "--author", "Reviewer", "app.ts", "File-level note");
    const listed: unknown = JSON.parse(await crit("comments", "--json"));
    assert.ok(Array.isArray(listed));
    const target = listed.find((c: { start_line?: number }) => c.start_line === 4) as { id: string } | undefined;
    assert.ok(target, "the line-4 comment is listed");
    await crit("comment", "--author", "Agent", "--reply-to", target.id, "--path", "app.ts", "--resolve", "Renamed");

    const outcome = await vscode.commands.executeCommand<LoadCommentsOutcome>("crit.loadComments");
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.deepEqual(
      outcome.threads.map((t) => [t.path, t.startLine, t.endLine, t.resolved, t.items]),
      [
        ["app.ts", 2, 3, false, 1],
        ["app.ts", 4, 4, true, 2],
      ],
      "file-level comment has no thread; resolved thread carries its reply",
    );
  });

  test("loading twice does not duplicate threads", async () => {
    await crit("comment", "--author", "Reviewer", "app.ts:1", "First");
    const first = await vscode.commands.executeCommand<LoadCommentsOutcome>("crit.loadComments");
    const second = await vscode.commands.executeCommand<LoadCommentsOutcome>("crit.loadComments");
    assert.equal(first.kind, "ok");
    assert.equal(second.kind, "ok");
    if (second.kind === "ok") assert.equal(second.threads.length, 1);
  });
});

suite("Comment commands check their arguments", () => {
  test("a missing or foreign argument is refused, not thrown", async () => {
    const run = (command: string, ...args: unknown[]): Thenable<unknown> =>
      vscode.commands.executeCommand(command, ...args);
    assert.deepEqual(await run("crit.resolve"), { kind: "unknown-thread" });
    assert.deepEqual(await run("crit.unresolve", { uri: "not-a-uri" }), { kind: "unknown-thread" });
    assert.deepEqual(await run("crit.askAgent", null), { kind: "unknown-thread" });
    assert.deepEqual(await run("crit.reply", { thread: {}, text: "x" }), { kind: "unknown-thread" });
    assert.deepEqual(await run("crit.replyResolve"), { kind: "unknown-thread" });
    assert.deepEqual(await run("crit.createComment", { text: "x" }), { kind: "unknown-thread" });
    assert.deepEqual(await run("crit.editComment"), { kind: "unknown-comment" });
    assert.deepEqual(await run("crit.deleteComment", {}), { kind: "unknown-comment" });
  });
});

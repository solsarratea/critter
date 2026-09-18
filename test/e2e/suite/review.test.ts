import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { critOnPath, runCrit } from "../../helpers/main";

type DumpReviewOutcome =
  | {
      kind: "ok";
      reviewFile: string;
      review: {
        comments: ReadonlyArray<{ id: string; path?: string; startLine: number; body: string; resolved: boolean }>;
      };
    }
  | { kind: "no-review"; reviewFile: string | null }
  | { kind: "failed" | "missing-binary" | "no-folder" | "untrusted" };

suite("Step 2: parse the review file", () => {
  const workspace = (): string => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, "the e2e host opens a temp git repo as the workspace");
    return folder.uri.fsPath;
  };
  const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);

  suiteSetup(function () {
    if (!critOnPath()) this.skip();
  });
  teardown(async () => {
    await crit("comment", "--clear");
  });

  test("reports no-review before any comment exists", async () => {
    const outcome = await vscode.commands.executeCommand<DumpReviewOutcome>("crit.dumpReview");
    assert.equal(outcome.kind, "no-review", JSON.stringify(outcome));
  });

  test("lists comments crit wrote, in crit's order, with scope and resolution", async () => {
    await crit("comment", "--author", "Reviewer", "Overall fine");
    await crit("comment", "--author", "Reviewer", "README.md:1", "Title needs work");
    const outcome = await vscode.commands.executeCommand<DumpReviewOutcome>("crit.dumpReview");
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.deepEqual(
      outcome.review.comments.map((c) => [c.path ?? "", c.startLine, c.body, c.resolved]),
      [
        ["", 0, "Overall fine", false],
        ["README.md", 1, "Title needs work", false],
      ],
    );
  });
});

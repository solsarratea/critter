import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { ReviewStore } from "../../../src/crit/reviewStore";
import { CommentRenderer } from "../../../src/editor/comments/commentRenderer";
import { CommentWriter } from "../../../src/workspace/commentWriter";
import { fixtureText } from "../../helpers/main";

suite("Local comment writes", () => {
  test("each operation loads the previous result, even after a rejected write", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "critter-queue-"));
    const store = new ReviewStore(path.join(dir, "review.json"));
    const controller = vscode.comments.createCommentController("queue-test", "Queue test");
    const threads = new CommentRenderer(controller);
    try {
      const folder = vscode.workspace.workspaceFolders?.[0];
      assert.ok(folder);
      fs.writeFileSync(store.reviewFile, fixtureText("review.json"));
      const snapshots: string[] = [];
      const writer = new CommentWriter({
        folder,
        threads,
        critPath: () => "crit",
        session: () => undefined,
        refresh: async () => undefined,
        log: () => {},
        load: async () => {
          snapshots.push(fs.readFileSync(store.reviewFile, "utf8"));
          if (snapshots.length === 1) throw new Error("read interrupted");
          await store.refresh();
          assert.ok(store.review);
          return { store, review: store.review };
        },
      });
      // Submit together. The snapshots expose overlapping loads without relying on timing.
      const rejected = assert.rejects(writer.delete("c_0a0704"), /read interrupted/);
      const results = await Promise.all([
        writer.edit("c_cae1c3", "New heading"),
        writer.movePath("src/auth.ts", "src/login.ts"),
        writer.setResolved("c_0a0704", true),
        writer.setResolved("c_cae1c3", true),
      ]);
      await rejected;
      for (const result of results) assert.equal(result.kind, "ok");
      assert.match(snapshots[2] ?? "", /New heading/);
      assert.ok(snapshots[3]?.includes("src/login.ts"));
      const edited = store.review?.comments.find((c) => c.id === "c_cae1c3");
      const moved = store.review?.comments.find((c) => c.id === "c_0a0704");
      assert.equal(edited?.body, "New heading");
      assert.equal(edited?.resolved, true);
      assert.equal(moved?.path, "src/login.ts");
      assert.equal(moved?.resolved, true);
      assert.deepEqual(fs.readdirSync(dir), ["review.json"]);
    } finally {
      threads.dispose();
      controller.dispose();
      store.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

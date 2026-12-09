import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { editBody, movePath, setResolved } from "../../src/crit/reviewEdit";
import { openCount } from "../../src/crit/reviewFile";
import { type ReviewChange, ReviewStore } from "../../src/crit/reviewStore";
import { rewriteReview } from "../../src/crit/reviewWrite";
import { fixtureText, waitFor } from "../helpers/main";

// The review file, its writer and its watcher together, on a real folder: no editor, no crit.
suite("review lifecycle, real files", function () {
  this.timeout(10_000);
  const now = "2026-12-08T10:00:00Z";
  let dir: string;
  let reviewFile: string;
  let store: ReviewStore;
  const changes: ReviewChange[] = [];

  setup(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "critter-review-"));
    reviewFile = path.join(dir, "review.json");
    fs.writeFileSync(reviewFile, fixtureText("review.json"));
    changes.length = 0;
    store = new ReviewStore(reviewFile, { debounceMs: 20, pollMs: 100 });
    await store.start();
    store.onDidChange((change) => changes.push(change));
  });
  teardown(async () => {
    store.dispose();
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
  });

  test("an edit, a resolve and a file rename reach the watcher, and the folder holds one file", async () => {
    const before = store.review;
    assert.ok(before);
    const open = openCount(before);

    assert.deepEqual(await rewriteReview(reviewFile, (text) => editBody(text, "c_0a0704", "Edited body", now)), {
      kind: "ok",
    });
    await waitFor(() => changes.length === 1, 3000, "the edit");
    assert.deepEqual(
      changes[0]?.diff.updated.map((c) => [c.id, c.body]),
      [["c_0a0704", "Edited body"]],
    );

    assert.equal((await rewriteReview(reviewFile, (text) => setResolved(text, "c_0a0704", true, now))).kind, "ok");
    await waitFor(() => changes.length === 2, 3000, "the resolve");
    assert.equal(store.review === undefined ? -1 : openCount(store.review), open - 1);

    assert.equal(
      (await rewriteReview(reviewFile, (text) => movePath(text, "src/auth.ts", "src/login.ts", now))).kind,
      "ok",
    );
    await waitFor(() => changes.length === 3, 3000, "the rename");
    assert.deepEqual(
      store.review?.comments.filter((c) => c.path === "src/login.ts").map((c) => c.id),
      ["c_0a0704", "c_353dd4"],
    );
    assert.equal(
      store.review?.comments.some((c) => c.path === "src/auth.ts"),
      false,
    );
    assert.deepEqual(fs.readdirSync(dir), ["review.json"]);
  });

  test("a refused change leaves the file and the watcher as they were", async () => {
    const text = fs.readFileSync(reviewFile, "utf8");
    const outcome = await rewriteReview(reviewFile, (current) => editBody(current, "c_absent", "x", now));
    assert.equal(outcome.kind, "failed");
    assert.equal(fs.readFileSync(reviewFile, "utf8"), text);
    await store.refresh();
    assert.equal(changes.length, 0);
    assert.deepEqual(fs.readdirSync(dir), ["review.json"]);
  });
});

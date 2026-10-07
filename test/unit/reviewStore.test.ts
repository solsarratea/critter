import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type ReviewChange, ReviewStore } from "../../src/crit/reviewStore";
import { fixtureText, waitFor } from "../helpers/main";

suite("ReviewStore", function () {
  this.timeout(10_000);
  let dir: string;
  let store: ReviewStore | undefined;
  const changes: ReviewChange[] = [];

  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "crit-store-"));
    changes.length = 0;
  });
  teardown(async () => {
    store?.dispose();
    store = undefined;
    await fs.promises
      .rm(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 })
      .catch((error: unknown) => console.warn(`reviewStore test: could not remove ${dir}: ${String(error)}`));
  });

  const start = async (reviewFile: string): Promise<ReviewStore> => {
    store = new ReviewStore(reviewFile, { debounceMs: 50, pollMs: 200 });
    await store.start();
    store.onDidChange((change) => changes.push(change));
    return store;
  };

  test("emits added, updated and removed as the file appears, changes and disappears", async () => {
    const reviewFile = path.join(dir, "review", "review.json");
    await start(reviewFile);
    assert.equal(store?.review, undefined, "no review yet");

    fs.mkdirSync(path.dirname(reviewFile));
    fs.writeFileSync(reviewFile, fixtureText("review.json"));
    await waitFor(() => changes.length === 1, 3000, "first change");
    assert.equal(changes[0]?.diff.added.length, 4);

    fs.writeFileSync(reviewFile, fixtureText("review.json").replace('"resolved": true,', '"resolved": false,'));
    await waitFor(() => changes.length === 2, 3000, "second change");
    assert.deepEqual(
      changes[1]?.diff.updated.map((c) => c.id),
      ["c_353dd4"],
    );

    fs.rmSync(reviewFile);
    await waitFor(() => changes.length === 3, 3000, "third change");
    assert.equal(changes[2]?.diff.removed.length, 4);
    assert.equal(changes[2]?.review, undefined);
  });

  test("reports a file that stays corrupt once, and again only when it changes", async () => {
    const reviewFile = path.join(dir, "review.json");
    fs.writeFileSync(reviewFile, '{"files": {');
    store = new ReviewStore(reviewFile, { debounceMs: 50, pollMs: 100 });
    const errors: string[] = [];
    store.onError((error) => errors.push(error.message));
    await store.start();
    assert.equal(store.review, undefined);
    assert.deepEqual(errors, [], "the first failure may be a half-written file");

    await waitFor(() => errors.length === 1, 3000, "the second failure on the same bytes");
    assert.match(errors[0] ?? "", /review file is not JSON/);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(errors.length, 1, "the same corrupt file is reported once");

    fs.writeFileSync(reviewFile, '{"files": []}');
    await waitFor(() => errors.length === 2, 3000, "a different corrupt file");
    assert.match(errors[1] ?? "", /files: expected an object/);

    fs.writeFileSync(reviewFile, fixtureText("review.json"));
    await waitFor(() => store?.review !== undefined, 3000, "the valid file");
    assert.equal(errors.length, 2);
  });

  test("ignores a half-written file and picks up the complete one", async () => {
    const reviewFile = path.join(dir, "review.json");
    fs.writeFileSync(reviewFile, fixtureText("review.json"));
    await start(reviewFile);
    assert.equal(store?.review?.comments.length, 4);

    fs.writeFileSync(reviewFile, '{"files": {');
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(changes.length, 0, "corrupt content produces no change");
    assert.equal(store?.review?.comments.length, 4, "previous review is kept");

    fs.writeFileSync(reviewFile, '{"review_round": 2, "files": {}}');
    await waitFor(() => changes.length === 1, 3000, "complete file");
    assert.equal(changes[0]?.diff.removed.length, 4);
  });

  test("refresh is idempotent and dispose stops events", async () => {
    const reviewFile = path.join(dir, "review.json");
    await start(reviewFile);
    await Promise.all([store?.refresh(), store?.refresh()]);
    store?.dispose();
    fs.writeFileSync(reviewFile, fixtureText("review.json"));
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(changes.length, 0);
  });

  test("reports a read error that is not a missing file", async function () {
    if (process.platform === "win32" || process.getuid?.() === 0) this.skip();
    const reviewFile = path.join(dir, "review.json");
    fs.writeFileSync(reviewFile, fixtureText("review.json"));
    await start(reviewFile);
    const errors: Error[] = [];
    store?.onError((error) => errors.push(error));
    fs.chmodSync(reviewFile, 0o000);
    fs.utimesSync(reviewFile, new Date(), new Date());
    await waitFor(() => errors.length > 0, 3000, "read error");
    assert.match(errors[0]?.message ?? "", /EACCES/);
    assert.equal(store?.review?.comments.length, 4, "previous review is kept");
    fs.chmodSync(reviewFile, 0o644);
  });

  test("a story or round change without comment changes still emits", async () => {
    const reviewFile = path.join(dir, "review.json");
    fs.writeFileSync(reviewFile, JSON.stringify({ review_round: 1, files: {} }));
    await start(reviewFile);
    fs.writeFileSync(reviewFile, JSON.stringify({ review_round: 1, files: {}, story: { version: 0, chapters: [] } }));
    await waitFor(() => changes.length === 1, 3000, "story change");
    assert.deepEqual(changes[0]?.diff, { added: [], updated: [], removed: [] });
    assert.deepEqual(changes[0]?.review?.story, { version: 0, chapters: [] });
    fs.writeFileSync(reviewFile, JSON.stringify({ review_round: 2, files: {}, story: { version: 0, chapters: [] } }));
    await waitFor(() => changes.length === 2, 3000, "round change");
  });
});

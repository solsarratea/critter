import * as assert from "node:assert/strict";
import { type Hunk, parseUnifiedDiff, untrackedHunk } from "../../src/crit/hunkIndex";
import { parseReview } from "../../src/crit/reviewFile";
import {
  type Cursor,
  changeBreadcrumb,
  changesTreeModel,
  changesWalk,
  describeChange,
  sideOfCursor,
} from "../../src/editor/changes/changesTreeModel";

const DIFF = `diff --git a/src/b.ts b/src/b.ts
--- a/src/b.ts
+++ b/src/b.ts
@@ -10,3 +10,4 @@
+x
@@ -40,2 +41,0 @@
-y
diff --git a/src/a.ts b/src/a.ts
--- /dev/null
+++ b/src/a.ts
@@ -0,0 +1,5 @@
+new
`;

suite("changesTreeModel", () => {
  test("one entry per file, sorted by path, with status and hunk count", () => {
    const model = changesTreeModel([...parseUnifiedDiff(DIFF), untrackedHunk("z.md", 2)], undefined);
    assert.deepEqual(
      model.map((f) => [f.path, f.hunks, describeChange(f)]),
      [
        ["src/a.ts", 1, "added · 1 hunk"],
        ["src/b.ts", 2, "modified · 2 hunks"],
        ["z.md", 1, "added · 1 hunk"],
      ],
    );
  });

  test("counts the file's open comments", () => {
    const review = parseReview(
      JSON.stringify({
        files: {
          "src/b.ts": {
            comments: [
              { id: "c1", start_line: 11, end_line: 11, body: "x" },
              { id: "c2", start_line: 12, end_line: 12, body: "y", resolved: true },
            ],
          },
        },
      }),
    );
    assert.ok(review.ok);
    const b = changesTreeModel(parseUnifiedDiff(DIFF), review.value).find((f) => f.path === "src/b.ts");
    assert.equal(b?.openComments, 1);
    assert.equal(describeChange(b as NonNullable<typeof b>), "modified · 2 hunks · 1 open");
  });

  test("no hunks yields an empty model", () => {
    assert.deepEqual(changesTreeModel(undefined, undefined), []);
  });
});

suite("changesWalk", () => {
  const hunk = (path: string, newStart: number, newLength = 2, status: Hunk["status"] = "modified"): Hunk => ({
    path,
    oldStart: newStart,
    oldLength: newLength,
    newStart,
    newLength,
    status,
  });
  const walk = changesWalk([hunk("b.ts", 30), hunk("a.ts", 10), hunk("b.ts", 5), hunk("gone.ts", 1, 3, "deleted")]);
  const from = (cursor: Cursor, direction: 1 | -1): number =>
    walk.stepFrom((stop) => sideOfCursor(stop.hunk, cursor), direction);

  test("the order is by path then by line, deleted files left out", () => {
    assert.deepEqual(
      walk.stops.map((s) => [s.hunk.path, s.hunk.newStart, s.fileIndex, s.fileCount, s.hunkIndex, s.hunkCount]),
      [
        ["a.ts", 10, 0, 2, 0, 1],
        ["b.ts", 5, 1, 2, 0, 2],
        ["b.ts", 30, 1, 2, 1, 2],
      ],
    );
    assert.deepEqual(changesWalk(undefined).stops, []);
  });

  test("a cursor between hunks steps to the next or the previous one, across files", () => {
    assert.equal(from({ path: "a.ts", line: 12 }, 1), 1, "next file");
    assert.equal(from({ path: "b.ts", line: 20 }, 1), 2);
    assert.equal(from({ path: "b.ts", line: 20 }, -1), 1);
    assert.equal(from({ path: "b.ts", line: 3 }, -1), 0, "previous file");
    assert.equal(from({ path: "zzz.ts", line: 1 }, 1), -1, "past the end");
    assert.equal(from({ path: "a.ts", line: 1 }, -1), -1, "before the start");
  });

  test("a cursor inside a hunk steps to its neighbour, not to the hunk itself", () => {
    assert.equal(from({ path: "b.ts", line: 6 }, 1), 2);
    assert.equal(from({ path: "b.ts", line: 6 }, -1), 0);
    assert.equal(from({ path: "b.ts", line: 31 }, 1), -1);
  });

  test("a context line is outside the change: the cursor on it steps to that hunk", () => {
    const withContext: Hunk = { ...hunk("a.ts", 1, 5), changeStart: 2, changeLength: 1 };
    assert.equal(sideOfCursor(withContext, { path: "a.ts", line: 1 }), 1);
    assert.equal(sideOfCursor(withContext, { path: "a.ts", line: 2 }), 0);
    assert.equal(sideOfCursor(withContext, { path: "a.ts", line: 4 }), -1);
  });

  test("the breadcrumb names the file and both positions", () => {
    const stop = walk.stops[2];
    assert.ok(stop);
    assert.equal(changeBreadcrumb(stop), "b.ts · hunk 2/2 · file 2/2");
  });
});

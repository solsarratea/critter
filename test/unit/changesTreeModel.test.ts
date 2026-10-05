import * as assert from "node:assert/strict";
import { parseUnifiedDiff, untrackedHunk } from "../../src/crit/hunkIndex";
import { parseReview } from "../../src/crit/reviewFile";
import { changesTreeModel, describeChange } from "../../src/editor/changes/changesTreeModel";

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

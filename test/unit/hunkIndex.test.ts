import * as assert from "node:assert/strict";
import { HunkIndex, parseUnifiedDiff, untrackedHunk } from "../../src/crit/hunkIndex";

const DIFF = `diff --git a/src/form.ts b/src/form.ts
index 1111111..2222222 100644
--- a/src/form.ts
+++ b/src/form.ts
@@ -1,5 +1,6 @@
 import x
+import y
@@ -40,4 +41,7 @@ function submit() {
-  old
+  new
diff --git a/src/session.ts b/src/session.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/session.ts
@@ -0,0 +1,12 @@
+export {}
diff --git a/old.ts b/old.ts
deleted file mode 100644
--- a/old.ts
+++ /dev/null
@@ -1,3 +0,0 @@
-gone
diff --git a/a.ts b/b.ts
similarity index 90%
rename from a.ts
rename to b.ts
--- a/a.ts
+++ b/b.ts
@@ -7 +7 @@
-x
+y
`;

suite("parseUnifiedDiff", () => {
  test("reads modified, added, deleted and renamed files with their hunk headers", () => {
    assert.deepEqual(
      parseUnifiedDiff(DIFF).map((h) => [h.path, h.oldStart, h.oldLength, h.newStart, h.newLength, h.status]),
      [
        ["src/form.ts", 1, 5, 1, 6, "modified"],
        ["src/form.ts", 40, 4, 41, 7, "modified"],
        ["src/session.ts", 0, 0, 1, 12, "added"],
        ["old.ts", 1, 3, 0, 0, "deleted"],
        ["b.ts", 7, 1, 7, 1, "renamed"],
      ],
    );
  });

  test("gives the changed lines of a hunk without its context lines", () => {
    const text = [
      "diff --git a/a.txt b/a.txt",
      "--- a/a.txt",
      "+++ b/a.txt",
      "@@ -1,5 +1,6 @@",
      " line 1",
      "-line 2",
      "+LINE 2",
      "+LINE 2b",
      " line 3",
      " line 4",
      " line 5",
      "@@ -12,4 +13,3 @@",
      " line 12",
      "-line 13",
      " line 14",
      " line 15",
      "",
    ].join("\n");
    assert.deepEqual(
      parseUnifiedDiff(text).map((h) => [h.newStart, h.newLength, h.changeStart, h.changeLength]),
      [
        [1, 6, 2, 2],
        [13, 3, 14, 1],
      ],
    );
  });
});

suite("HunkIndex", () => {
  const index = new HunkIndex([...parseUnifiedDiff(DIFF), untrackedHunk("notes.md", 3)]);

  test("resolves crit's (path, old_start) ids, including added and untracked files", () => {
    assert.equal(index.resolve("src/form.ts", 40)?.newStart, 41);
    assert.equal(index.resolve("src/session.ts", 0)?.newStart, 1);
    assert.deepEqual(index.resolve("notes.md", 0), {
      path: "notes.md",
      oldStart: 0,
      oldLength: 0,
      newStart: 1,
      newLength: 3,
      status: "added",
    });
    assert.equal(index.size, 6);
  });

  test("an old_start inside a hunk's old range still resolves; outside, it does not", () => {
    assert.equal(index.resolve("src/form.ts", 42)?.newStart, 41);
    assert.equal(index.resolve("src/form.ts", 99), undefined);
    assert.equal(index.resolve("missing.ts", 1), undefined);
  });
});

import * as assert from "node:assert/strict";
import { locateAnchor } from "../../src/editor/comments/anchor";

const doc = ["a", "b", "target one", "target two", "c", "d"];

suite("locateAnchor", () => {
  test("text still at crit's lines is in place; no anchor means nothing to check", () => {
    assert.deepEqual(locateAnchor(doc, "target one\ntarget two", { start: 2, end: 3 }), { kind: "in-place" });
    assert.deepEqual(locateAnchor(doc, undefined, { start: 2, end: 3 }), { kind: "in-place" });
  });

  test("text that moved is found by exact match and reported with its new span", () => {
    const shifted = ["x", "y", "z", ...doc];
    assert.deepEqual(locateAnchor(shifted, "target one\ntarget two", { start: 2, end: 3 }), {
      kind: "moved",
      lines: { start: 5, end: 6 },
    });
  });

  test("re-indented text is found by the whitespace-normalised match", () => {
    const reindented = ["a", "b", "    target  one", "\ttarget two", "c"];
    assert.deepEqual(locateAnchor(reindented, "target one\ntarget two", { start: 0, end: 1 }), {
      kind: "moved",
      lines: { start: 2, end: 3 },
    });
  });

  test("the occurrence nearest to the expected line wins", () => {
    const twice = ["dup", "p", "q", "r", "dup", "s"];
    assert.deepEqual(locateAnchor(twice, "dup", { start: 3, end: 3 }), { kind: "moved", lines: { start: 4, end: 4 } });
  });

  test("text that is gone is missing", () => {
    assert.deepEqual(locateAnchor(doc, "not here", { start: 2, end: 2 }), { kind: "missing" });
  });
});

import * as assert from "node:assert/strict";
import { editorAllowed, failureOf, readVerdict, timeoutMs } from "../e2e/runnerRules";

suite("editor runner rules", () => {
  test("the editor starts only with the flag or the variable", () => {
    assert.equal(editorAllowed([], {}), false);
    assert.equal(editorAllowed([], { ALLOW_EDITOR_TESTS: "0" }), false);
    assert.equal(editorAllowed(["--allow-editor"], {}), true);
    assert.equal(editorAllowed([], { ALLOW_EDITOR_TESTS: "1" }), true);
  });

  test("the time limit has a default and refuses a value that is not a positive whole number", () => {
    assert.equal(timeoutMs(undefined, 600_000), 600_000);
    assert.equal(timeoutMs("", 600_000), 600_000);
    assert.equal(timeoutMs("90000", 600_000), 90_000);
    for (const bad of ["abc", "0", "-5", "1.5", "10s"]) {
      assert.throws(() => timeoutMs(bad, 600_000), /CRIT_TEST_TIMEOUT_MS/, bad);
    }
  });

  test("a verdict is results, missing or malformed, never a silent zero", () => {
    assert.deepEqual(readVerdict(undefined), { kind: "missing" });
    assert.deepEqual(readVerdict('{"passes":3,"failures":1,"tests":4,"pending":0}'), {
      kind: "results",
      results: { passes: 3, failures: 1, tests: 4, pending: 0 },
    });
    for (const bad of ["", "{", "[]", "null", '{"passes":3}', '{"passes":"3","failures":0,"tests":3,"pending":0}']) {
      assert.equal(readVerdict(bad).kind, "malformed", bad);
    }
    assert.equal(readVerdict('{"passes":-1,"failures":0,"tests":1,"pending":0}').kind, "malformed");
  });

  test("a run passes only with tests, no failure and no skip that is not allowed", () => {
    const results = { passes: 5, failures: 0, tests: 5, pending: 0 };
    assert.equal(failureOf(results, false), undefined);
    assert.match(failureOf({ ...results, failures: 2 }, false) ?? "", /2 test\(s\) failed/);
    assert.equal(failureOf({ passes: 0, failures: 0, tests: 0, pending: 0 }, false), "no test ran");
    assert.match(failureOf({ ...results, pending: 1 }, false) ?? "", /skipped/);
    assert.equal(failureOf({ ...results, pending: 1 }, true), undefined);
  });
});

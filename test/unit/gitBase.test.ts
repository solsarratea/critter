import * as assert from "node:assert/strict";
import { decodeBaseQuery, encodeBaseQuery, isMissingAtRef, isSafeRef, showArgs } from "../../src/crit/gitBase";

suite("gitBase", () => {
  test("show arguments are relative to the cwd", () => {
    assert.deepEqual(showArgs("abc123", "src/deep/a.ts"), ["show", "abc123:./src/deep/a.ts"]);
  });

  test("base query round-trips and rejects junk", () => {
    const query = { folder: "/repo/sub", ref: "abc123" };
    assert.deepEqual(decodeBaseQuery(encodeBaseQuery(query)), query);
    assert.equal(decodeBaseQuery("not json"), undefined);
    assert.equal(decodeBaseQuery(JSON.stringify({ folder: "/repo", ref: "" })), undefined);
    assert.equal(decodeBaseQuery(JSON.stringify({ ref: "abc" })), undefined);
  });

  test("recognises git's 'not at that ref' messages", () => {
    assert.ok(isMissingAtRef("fatal: path 'new.ts' exists on disk, but not in 'abc123'"));
    assert.ok(isMissingAtRef("fatal: path 'gone.ts' does not exist in 'abc123'"));
    assert.ok(!isMissingAtRef("fatal: not a git repository"));
  });

  test("a ref that git would read as an option is refused", () => {
    assert.equal(isSafeRef("abc123"), true);
    assert.equal(isSafeRef("origin/main"), true);
    assert.equal(isSafeRef("--output=/tmp/x"), false);
    assert.equal(isSafeRef("-U0"), false);
    assert.equal(isSafeRef(""), false);
  });
});

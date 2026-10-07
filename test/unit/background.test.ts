import * as assert from "node:assert/strict";
import { background } from "../../src/crit/background";

suite("background", () => {
  test("a rejection is logged with its label and message", async () => {
    const lines: string[] = [];
    background(Promise.reject(new Error("boom")), (text) => lines.push(text), "crit: refresh");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(lines, ["crit: refresh: boom"]);
  });

  test("a non-Error rejection and a fulfilled promise", async () => {
    const lines: string[] = [];
    background(Promise.reject("nope"), (text) => lines.push(text), "a");
    background(Promise.resolve(42), (text) => lines.push(text), "b");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(lines, ["a: nope"]);
  });
});

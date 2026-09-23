import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rewriteReview } from "../../src/crit/reviewWrite";

suite("rewriteReview", () => {
  let dir: string;
  let file: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "crit-write-"));
    file = path.join(dir, "review.json");
    fs.writeFileSync(file, '{"a":1}\n');
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test("replaces the file with the transformed text and leaves no temp file", async () => {
    const outcome = await rewriteReview(file, (text) => ({ ok: true, value: text.replace("1", "2") }));
    assert.deepEqual(outcome, { kind: "ok" });
    assert.equal(fs.readFileSync(file, "utf8"), '{"a":2}\n');
    assert.deepEqual(fs.readdirSync(dir), ["review.json"]);
  });

  test("leaves the file alone on a concurrent change, a transform failure or a missing file", async () => {
    const raced = await rewriteReview(file, (text) => {
      fs.writeFileSync(file, '{"a":1,"b":"someone else"}\n');
      return { ok: true, value: text.replace("1", "2") };
    });
    assert.equal(raced.kind, "failed");
    assert.equal(fs.readFileSync(file, "utf8"), '{"a":1,"b":"someone else"}\n');
    assert.deepEqual(fs.readdirSync(dir), ["review.json"]);

    const rejected = await rewriteReview(file, () => ({ ok: false, reason: "nope" }));
    assert.deepEqual(rejected, { kind: "failed", message: "nope" });
    assert.equal(fs.readFileSync(file, "utf8"), '{"a":1,"b":"someone else"}\n');

    const missing = await rewriteReview(path.join(dir, "missing.json"), (text) => ({ ok: true, value: text }));
    assert.equal(missing.kind, "failed");
  });
});

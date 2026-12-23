import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rewriteReview } from "../../src/crit/reviewWrite";

suite("review write safety", function () {
  this.timeout(20_000);
  let dir: string;
  let file: string;
  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "critter-write-"));
    file = path.join(dir, "review.json");
    fs.writeFileSync(file, '{"a":1}\n');
  });
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test("a link at the old temporary path does not receive the write", function () {
    if (process.platform === "win32") return this.skip(); // a link needs a privilege on Windows
    const sentinel = path.join(dir, "sentinel.txt");
    fs.writeFileSync(sentinel, "do not change\n");
    const planted = `${file}.tmp-${process.pid}`;
    fs.symlinkSync(sentinel, planted);
    return rewriteReview(file, (text) => ({ ok: true, value: text.replace("1", "2") })).then((outcome) => {
      assert.deepEqual(outcome, { kind: "ok" });
      assert.equal(fs.readFileSync(sentinel, "utf8"), "do not change\n", "the target of the link changed");
      assert.equal(fs.lstatSync(file).isSymbolicLink(), false, "the review file became a link");
      assert.equal(fs.readFileSync(file, "utf8"), '{"a":2}\n');
      assert.equal(fs.lstatSync(planted).isSymbolicLink(), true, "the write removed a path it did not create");
    });
  });

  test("the temporary file is new for each write, and it never replaces a path that exists", async () => {
    const open = fs.promises.open;
    const seen: { path: string; flags: unknown }[] = [];
    fs.promises.open = (async (...args: Parameters<typeof open>) => {
      seen.push({ path: String(args[0]), flags: args[1] });
      return open(...args);
    }) as typeof open;
    try {
      await rewriteReview(file, (text) => ({ ok: true, value: text.replace("1", "2") }));
      await rewriteReview(file, (text) => ({ ok: true, value: text.replace("2", "3") }));
    } finally {
      fs.promises.open = open;
    }
    assert.equal(seen.length, 2);
    assert.deepEqual(
      seen.map((call) => call.flags),
      ["wx", "wx"],
    );
    assert.notEqual(seen[0]?.path, seen[1]?.path);
    assert.deepEqual(fs.readdirSync(dir), ["review.json"], "a temporary file stays");
  });

  test("a write keeps the permissions of the review file", async function () {
    if (process.platform === "win32") return this.skip(); // no permission bits on Windows
    fs.chmodSync(file, 0o600);
    assert.deepEqual(await rewriteReview(file, (text) => ({ ok: true, value: text.replace("1", "2") })), {
      kind: "ok",
    });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });

  test("a retry refuses to overwrite an external change and cleans up", async () => {
    const rename = fs.promises.rename;
    let attempts = 0;
    fs.promises.rename = async (from, to) => {
      if (to !== file || ++attempts > 1) return rename(from, to);
      fs.writeFileSync(file, '{"a":3}\n');
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    try {
      const result = await rewriteReview(file, () => ({ ok: true, value: '{"a":2}\n' }));
      assert.ok(result.kind === "failed");
      assert.match(result.message, /review changed/);
      assert.equal(attempts, 1);
      assert.equal(fs.readFileSync(file, "utf8"), '{"a":3}\n');
      assert.deepEqual(fs.readdirSync(dir), ["review.json"]);
    } finally {
      fs.promises.rename = rename;
    }
  });

  test("a failed write leaves the review as it was and no temporary file", async () => {
    const rename = fs.promises.rename;
    fs.promises.rename = async () => {
      throw new Error("no rename today");
    };
    let outcome: Awaited<ReturnType<typeof rewriteReview>>;
    try {
      outcome = await rewriteReview(file, (text) => ({ ok: true, value: text.replace("1", "2") }));
    } finally {
      fs.promises.rename = rename;
    }
    assert.equal(outcome.kind, "failed");
    assert.equal(fs.readFileSync(file, "utf8"), '{"a":1}\n');
    assert.deepEqual(fs.readdirSync(dir), ["review.json"]);
  });
});

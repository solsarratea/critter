import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rewriteReview } from "../../src/crit/reviewWrite";
import { knownDefect } from "../helpers/knownDefect";

// Audit cases E01 to E03 (docs/AUDIT-AND-ROADMAP.md) on temporary files only.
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

  test("E01: a link at the old temporary path does not receive the write", function () {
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

  test("E01: the temporary file is new for each write, and it never replaces a path that exists", async () => {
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

  test("E01: a write keeps the permissions of the review file", async function () {
    if (process.platform === "win32") return this.skip(); // no permission bits on Windows
    fs.chmodSync(file, 0o600);
    assert.deepEqual(await rewriteReview(file, (text) => ({ ok: true, value: text.replace("1", "2") })), {
      kind: "ok",
    });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });

  test("E01: a failed write leaves the review as it was and no temporary file", async () => {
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

  // Found here: the two calls share one temporary path, so a call reports ok for the other change.
  knownDefect("E02", "with two writes at the same time, each result matches the file", async () => {
    for (let trial = 0; trial < 20; trial++) {
      fs.writeFileSync(file, '{"a":1,"b":1}\n');
      const [first, second] = await Promise.all([
        rewriteReview(file, (text) => ({ ok: true, value: text.replace('"a":1', '"a":2') })),
        rewriteReview(file, (text) => ({ ok: true, value: text.replace('"b":1', '"b":2') })),
      ]);
      const text = fs.readFileSync(file, "utf8");
      const kept = [text.includes('"a":2'), text.includes('"b":2')];
      const note = `trial ${trial}: ${first.kind}, ${second.kind}, ${text.trim()}`;
      assert.equal(first.kind === "ok", kept[0], `the first result does not match the file. ${note}`);
      assert.equal(second.kind === "ok", kept[1], `the second result does not match the file. ${note}`);
      assert.deepEqual(fs.readdirSync(dir), ["review.json"], `a temporary file stays. ${note}`);
    }
  });

  knownDefect("E03", "a write from another process directly before the rename is not lost", async () => {
    const rename = fs.promises.rename;
    fs.promises.rename = async (from, to) => {
      fs.writeFileSync(file, '{"a":1,"external":true}\n');
      await rename(from, to);
    };
    let outcome: Awaited<ReturnType<typeof rewriteReview>>;
    try {
      outcome = await rewriteReview(file, (text) => ({ ok: true, value: text.replace("1", "2") }));
    } finally {
      fs.promises.rename = rename;
    }
    const keptExternal = fs.readFileSync(file, "utf8").includes('"external":true');
    assert.ok(outcome.kind === "failed" || keptExternal, "the write reported ok and the external edit is gone");
  });
});

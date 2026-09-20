import * as assert from "node:assert/strict";
import { shellQuote } from "../../src/crit/shell";

suite("shellQuote", () => {
  test("quotes for POSIX and Windows shells", () => {
    assert.equal(shellQuote("plain", "darwin"), "plain");
    assert.equal(shellQuote("two words\nlines", "linux"), "'two words\nlines'");
    assert.equal(shellQuote("it's", "linux"), "'it'\\''s'");
    assert.equal(shellQuote('say "hi"', "win32"), '"say ""hi"""');
  });
});

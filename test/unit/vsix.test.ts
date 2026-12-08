import * as assert from "node:assert/strict";
import { compareWithAllowlist } from "../../scripts/vsix";

suite("VSIX allowlist", () => {
  const full = [
    "[Content_Types].xml",
    "extension.vsixmanifest",
    "extension/LICENSE.txt",
    "extension/dist/extension.js",
    "extension/media/critter.png",
    "extension/media/speech-bubble.svg",
    "extension/package.json",
    "extension/readme.md",
  ];

  test("the exact file set passes in any order", () => {
    assert.deepEqual(compareWithAllowlist([...full].reverse()), { missing: [], extra: [] });
  });

  test("a file that is absent and a file that is not allowed are both named", () => {
    const listing = [...full.filter((file) => file !== "extension/readme.md"), "extension/src/extension.ts"];
    assert.deepEqual(compareWithAllowlist(listing), {
      missing: ["extension/readme.md"],
      extra: ["extension/src/extension.ts"],
    });
  });
});

import * as assert from "node:assert/strict";
import { chapterLink, parseChapterLink } from "../../src/editor/story/storyLinks";

suite("storyLinks", () => {
  const link = { folder: "file:///my repo/a&b", chapterId: 'ch 1&x="y"' };

  test("a chapter link round-trips, decoded by the editor or not", () => {
    const uri = chapterLink("vscodium", "solsarratea.critter", link);
    const [head, query = ""] = uri.split("?");
    assert.equal(head, "vscodium://solsarratea.critter/story/chapter");
    assert.ok(!/[\s()"]/.test(query), "the query is safe inside a markdown link target");
    assert.deepEqual(parseChapterLink("/story/chapter", query), link);
    assert.deepEqual(parseChapterLink("/story/chapter", decodeURIComponent(query)), link);
  });

  test("other paths and malformed queries name no chapter", () => {
    assert.equal(parseChapterLink("/other", JSON.stringify(link)), undefined);
    assert.equal(parseChapterLink("/story/chapter", "%"), undefined);
    assert.equal(parseChapterLink("/story/chapter", '{"folder":1,"chapterId":"c"}'), undefined);
  });
});

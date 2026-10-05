import * as assert from "node:assert/strict";
import { statusText, statusTooltip } from "../../src/editor/statusText";

suite("statusText", () => {
  test("shows round and open count for a review", () => {
    assert.equal(
      statusText({ kind: "review", round: 2, open: 3, resolved: 1 }),
      "$(comment-discussion) Critter · round 2 · 3 open",
    );
  });

  test("names the other states", () => {
    assert.equal(statusText({ kind: "no-review" }), "$(comment-discussion) Critter · no review");
    assert.equal(statusText({ kind: "unavailable", reason: "x" }), "$(comment-discussion) Critter · unavailable");
    assert.equal(statusText({ kind: "restricted" }), "$(comment-discussion) Critter · Restricted Mode");
  });

  test("the tooltip carries the resolved count and the reason", () => {
    assert.match(statusTooltip({ kind: "review", round: 1, open: 0, resolved: 4 }, "repo"), /0 open, 4 resolved/);
    assert.match(statusTooltip({ kind: "unavailable", reason: "binary not found" }, "repo"), /binary not found/);
    assert.match(statusTooltip({ kind: "restricted" }, "repo"), /repo is open in Restricted Mode/);
  });
});

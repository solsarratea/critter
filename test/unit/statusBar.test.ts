import * as assert from "node:assert/strict";
import { statusText, statusTooltip } from "../../src/editor/ui/statusText";

suite("statusText", () => {
  test("shows round and open count for a review", () => {
    assert.equal(
      statusText({ kind: "review", round: 2, open: 3, resolved: 1 }),
      "$(comment-discussion) Crit · round 2 · 3 open",
    );
    assert.equal(
      statusText({ kind: "review", round: 2, open: 3, resolved: 1, waiting: true }),
      "$(comment-discussion) Crit · round 2 · 3 open · waiting for agent",
    );
  });

  test("names the other states", () => {
    assert.equal(statusText({ kind: "no-review" }), "$(comment-discussion) Crit · no review");
    assert.equal(statusText({ kind: "unavailable", reason: "x" }), "$(comment-discussion) Crit · unavailable");
  });

  test("the tooltip carries the resolved count and the reason", () => {
    assert.match(statusTooltip({ kind: "review", round: 1, open: 0, resolved: 4 }, "repo"), /0 open, 4 resolved/);
    assert.match(statusTooltip({ kind: "unavailable", reason: "binary not found" }, "repo"), /binary not found/);
  });
});

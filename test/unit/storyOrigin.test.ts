import * as assert from "node:assert/strict";
import type { ResolvedStory } from "../../src/editor/story/resolvedStory";

import { describeFreshness, StoryOrigin } from "../../src/editor/story/storyOrigin";
import { memoryStore, resolvedStory } from "../helpers/story";

function resolved(overrides: Partial<ResolvedStory> = {}): ResolvedStory {
  return resolvedStory({ chapters: [], support: [], stale: 0, ...overrides });
}

suite("StoryOrigin", () => {
  test("records the first sighting and keeps it", async () => {
    const m = memoryStore();
    const origin = new StoryOrigin(m, "review.json", "fp");
    assert.equal(origin.get(), undefined);
    const first = await origin.noteSeen("abcdef0123", new Date("2026-10-04T12:00:00Z"));
    assert.deepEqual(first, { seenAt: "2026-10-04T12:00:00.000Z", head: "abcdef0123" });
    const again = await origin.noteSeen("fffffff", new Date("2026-10-05T12:00:00Z"));
    assert.deepEqual(again, first);
    assert.equal(new StoryOrigin(m, "review.json", "other").get(), undefined);
  });
});

suite("describeFreshness", () => {
  test("a matching story is only dated", () => {
    const fresh = describeFreshness(resolved(), { seenAt: "2026-10-04T12:00:00Z", head: "abcdef0123" });
    assert.match(fresh.written, /^Written .* at abcdef0$/);
    assert.equal(fresh.outdated, undefined);
  });

  test("stale and new hunks are counted", () => {
    const fresh = describeFreshness(resolved({ stale: 1, unplaced: 5 }), undefined);
    assert.equal(fresh.written, "Written at an unknown time");
    assert.equal(fresh.outdated, "1 hunk no longer match, 5 new hunks not in the story");
  });
});

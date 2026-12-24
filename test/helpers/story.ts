import * as assert from "node:assert/strict";
import { parseStory } from "../../src/crit/story";
import type { ResolvedStory } from "../../src/editor/story/resolvedStory";
import type { MementoLike } from "../../src/editor/story/storyMemento";
import { fixtureText } from "./main";

/** The story fixture resolved against a diff where ch2's only hunk went stale; `overrides` replace whole fields. */
export function resolvedStory(overrides: Partial<ResolvedStory> = {}): ResolvedStory {
  const parsed = parseStory(JSON.parse(fixtureText("story.json")));
  assert.ok(parsed.ok);
  return {
    story: parsed.value,
    chapters: [
      {
        id: "ch1",
        title: "Client validation",
        summary: "The form validates before submit.",
        hunks: [
          { filePath: "src/form.ts", oldStart: 1, newStart: 1, newLength: 6, status: "modified" },
          { filePath: "src/form.ts", oldStart: 40, newStart: 41, newLength: 7, status: "modified" },
        ],
      },
      {
        id: "ch2",
        title: "Redis sessions",
        summary: "Sessions live in Redis.",
        diagram: "flowchart LR\n  app --> redis",
        hunks: [{ filePath: "src/session.ts", oldStart: 0 }],
      },
    ],
    support: [
      {
        reason: "Lockfile churn.",
        hunks: [{ filePath: "package-lock.json", oldStart: 12, newStart: 12, newLength: 3, status: "modified" }],
      },
    ],
    placed: 3,
    stale: 1,
    unplaced: 0,
    ...overrides,
  };
}

export function memoryStore(): MementoLike & { readonly store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  return {
    store,
    get: <T>(key: string) => store.get(key) as T | undefined,
    update: async (key, value) => {
      store.set(key, value);
    },
  };
}

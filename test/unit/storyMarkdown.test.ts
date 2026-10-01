import * as assert from "node:assert/strict";
import { parseStory } from "../../src/crit/story";
import { walkOrder } from "../../src/editor/storyWalk";
import { storyMarkdown } from "../../src/editor/ui/storyMarkdown";
import type { ResolvedStory } from "../../src/editor/ui/storyTreeModel";
import { fixtureText } from "../helpers/main";

function resolved(): ResolvedStory {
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
  };
}

suite("storyMarkdown", () => {
  const linkFor = (h: { filePath: string; newStart: number }) => `file:///repo/${h.filePath}#L${h.newStart}`;

  test("renders prologue, chapter list with progress, chapters with links, and support", () => {
    const md = storyMarkdown(resolved(), { readChapters: new Set(["ch1"]), linkFor });
    assert.match(md, /^# Login rework\n/);
    assert.match(md, /## Key changes\n\n- Client-side validation\n- Redis session store/);
    assert.match(md, /## Risks\n\n- Sessions are lost on deploy/);
    assert.match(md, /1\. \[Client validation\]\(#1-client-validation\) — 2\/2 hunks · read/);
    assert.match(md, /2\. \[Redis sessions\]\(#2-redis-sessions\) — 0\/1 hunks\n/);
    assert.match(
      md,
      /## 1\. Client validation\n\nThe form validates before submit\.\n\n- \[src\/form\.ts:1\]\(file:\/\/\/repo\/src\/form\.ts#L1\) · modified/,
    );
    assert.match(md, /- src\/session\.ts \(stale\)/);
    assert.match(
      md,
      /## Supporting changes\n\n- \[package-lock\.json:12\]\(file:\/\/\/repo\/package-lock\.json#L12\) — Lockfile churn\./,
    );
  });

  test("marks the current chapter and emits chapter diagrams as mermaid fences", () => {
    const story = resolved();
    const current = walkOrder(story)[0];
    const md = storyMarkdown(story, {
      readChapters: new Set(),
      linkFor,
      ...(current === undefined ? {} : { current }),
    });
    assert.match(md, /— 2\/2 hunks · current/);
    assert.match(
      md,
      /## 2\. Redis sessions\n\nSessions live in Redis\.\n\n```mermaid\nflowchart LR\n {2}app --> redis\n```/,
    );
  });

  test("story text cannot inject HTML, links or a fence break into the preview", () => {
    const base = resolved();
    const [first, ...rest] = base.chapters;
    assert.ok(first);
    const hostile: ResolvedStory = {
      ...base,
      chapters: [
        {
          ...first,
          title: "T](command:evil) <b>",
          summary: 'See [here](command:evil) and <a href="command:evil">x</a>, but keep `Map<string>` and **bold**.',
          diagram: "graph\n```\n[x](command:evil)",
          hunks: [{ filePath: "a)](command:evil).ts", oldStart: 1, newStart: 1, newLength: 1 }],
        },
        ...rest,
      ],
    };
    const md = storyMarkdown(hostile, {
      readChapters: new Set(),
      linkFor: (h) => `file:///repo/${h.filePath}#L${h.newStart}`,
    });
    assert.ok(
      !/\]\(command:/.test(md.replace(/````mermaid[\s\S]*?````/g, "")),
      "no live command link outside the diagram",
    );
    assert.ok(!/(^|[^\\])<[ab]/m.test(md), "no raw HTML tag");
    assert.match(md, /`Map<string>` and \*\*bold\*\*/, "code spans and emphasis survive");
    assert.match(md, /````mermaid\ngraph\n```\n/, "the fence outgrows the backticks inside the diagram");
    assert.match(md, /\(file:\/\/\/repo\/a%29\]%28command:evil%29\.ts#L1\)/, "the link target cannot close early");
  });
});

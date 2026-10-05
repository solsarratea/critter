import * as assert from "node:assert/strict";
import type { ResolvedStory } from "../../src/editor/story/resolvedStory";
import { storyMarkdown } from "../../src/editor/story/storyMarkdown";
import { walkOrder } from "../../src/editor/story/storyWalk";
import { resolvedStory } from "../helpers/story";

suite("storyMarkdown", () => {
  const linkFor = (h: { filePath: string; newStart: number }) => `file:///repo/${h.filePath}#L${h.newStart}`;

  test("renders prologue, chapter list with progress, chapters linked to the Story view, and support", () => {
    const md = storyMarkdown(resolvedStory(), {
      readChapters: new Set(["ch1"]),
      linkFor,
      chapterLink: (id) => `vscode://x.y/story/chapter?${id}`,
    });
    assert.match(md, /^# Login rework\n/);
    assert.match(md, /## Key changes\n\n- Client-side validation\n- Redis session store/);
    assert.match(md, /## Risks\n\n- Sessions are lost on deploy/);
    assert.match(md, /1\. \[Client validation\]\(#1-client-validation\) — 2\/2 hunks · read/);
    assert.match(md, /2\. \[Redis sessions\]\(#2-redis-sessions\) — 0\/1 hunks\n/);
    assert.match(
      md,
      /## 1\. Client validation\n\nThe form validates before submit\.\n\n\[Show in Story view\]\(vscode:\/\/x\.y\/story\/chapter\?ch1\)\n\n## 2\./,
    );
    assert.ok(!/form\.ts|session\.ts/.test(md), "a chapter's hunks are not listed");
    assert.match(
      md,
      /## Supporting changes\n\n- \[package-lock\.json:12\]\(file:\/\/\/repo\/package-lock\.json#L12\) — Lockfile churn\./,
    );
  });

  test("marks the current chapter and emits chapter diagrams as mermaid fences", () => {
    const story = resolvedStory();
    const current = walkOrder(story)[0];
    const md = storyMarkdown(story, {
      readChapters: new Set(),
      linkFor,
      ...(current === undefined ? {} : { current }),
    });
    assert.match(md, /— 2\/2 hunks · current/);
    assert.ok(!md.includes("Show in Story view"), "no chapter link without a link builder");
    assert.match(
      md,
      /## 2\. Redis sessions\n\nSessions live in Redis\.\n\n```mermaid\nflowchart LR\n {2}app --> redis\n```/,
    );
  });

  test("story text cannot inject HTML, links or a fence break into the preview", () => {
    const base = resolvedStory();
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
        },
        ...rest,
      ],
      support: [{ reason: "r", hunks: [{ filePath: "a)](command:evil).ts", oldStart: 1, newStart: 1, newLength: 1 }] }],
    };
    const md = storyMarkdown(hostile, {
      readChapters: new Set(),
      linkFor: (h) => `file:///repo/${h.filePath}#L${h.newStart}`,
      chapterLink: (id) => `vscode://x.y/story/chapter?${id}) [x](command:evil`,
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

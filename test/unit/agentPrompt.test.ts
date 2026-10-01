import * as assert from "node:assert/strict";
import { agentPrompt, promptPointer, storyAuthorPrompt } from "../../src/crit/agentPrompt";
import { parseReview } from "../../src/crit/reviewFile";
import { fixtureText } from "../helpers/main";

const comments = () => {
  const parsed = parseReview(fixtureText("review.json"));
  assert.ok(parsed.ok);
  return parsed.value.comments;
};

suite("agentPrompt", () => {
  test("lists every unresolved comment with its location and skips resolved ones", () => {
    const built = agentPrompt(comments(), { agentName: "Claude Code" });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.deepEqual(built.ids, ["r_b9b2b9", "c_cae1c3", "c_0a0704"], "c_353dd4 is resolved");
    assert.match(built.prompt, /- r_b9b2b9 \(review-level\): Overall the change is small and safe/);
    assert.match(built.prompt, /- c_cae1c3 \(file notes\.md\): Notes need a heading per section/);
    assert.match(
      built.prompt,
      /- c_0a0704 \(src\/auth\.ts:2\) \[1 earlier reply\]: Handle empty user names explicitly/,
    );
    assert.match(built.prompt, /--author 'Claude Code'/);
    assert.match(built.prompt, /do not pass --resolve/);
  });

  test("a single comment produces a single-comment prompt", () => {
    const built = agentPrompt(comments(), { agentName: "Agent", onlyId: "c_0a0704" });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.deepEqual(built.ids, ["c_0a0704"]);
    assert.match(built.prompt, /^Address this crit review comment/);
    assert.doesNotMatch(built.prompt, /r_b9b2b9/);
  });

  test("nothing unresolved, or an unknown id, yields no-comments", () => {
    assert.equal(agentPrompt(comments(), { agentName: "A", onlyId: "c_353dd4" }).kind, "no-comments");
    assert.equal(agentPrompt([], { agentName: "A" }).kind, "no-comments");
  });
});

suite("prompt safety", () => {
  test("control characters in a comment body never reach the prompt", () => {
    const [first] = comments();
    assert.ok(first);
    const built = agentPrompt([{ ...first, resolved: false, body: "nit\u001b[201~ typed\u0007\u009b" }], {
      agentName: "Agent",
    });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.match(built.prompt, /: nit\[201~ typed$/m);
    for (const ch of ["\u001b", "\u0007", "\u009b"]) assert.ok(!built.prompt.includes(ch));
  });

  test("the terminal pointer is a fixed sentence around the path", () => {
    assert.equal(
      promptPointer(".crit/agent/prompt/prompt-1.md"),
      "Read .crit/agent/prompt/prompt-1.md in this repository and follow the instructions in it.",
    );
  });
});

suite("storyAuthorPrompt", () => {
  test("names the guide, prep and story paths and the ingest command, and forbids the review loop", () => {
    const prompt = storyAuthorPrompt({ guidePath: "/s/guide.md", prepPath: "/s/prep.txt", storyPath: "/s/story.json" });
    assert.match(prompt, /Read \/s\/guide\.md/);
    assert.match(prompt, /Read \/s\/prep\.txt/);
    assert.match(prompt, /crit story --story-file \/s\/story\.json --no-open/);
    assert.match(prompt, /do not run bare crit/);
    assert.match(prompt, /every hunk[\s\S]*exactly once/);
  });
});

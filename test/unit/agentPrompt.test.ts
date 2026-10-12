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

suite("agentPrompt, later rounds in the same agent session", () => {
  const reviewerReply = { id: "r_new", body: "Still fails for a name of spaces", author: "Reviewer" };

  test("the second round lists new comments only and leaves out what the agent already answered", () => {
    // c_0a0704 was handed off before and the agent's reply is its latest
    const built = agentPrompt(comments(), { agentName: "Agent", earlier: new Map([["c_0a0704", 0]]), round: 2 });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.deepEqual(built.ids, ["r_b9b2b9", "c_cae1c3"]);
    assert.match(built.prompt, /^Round 2 of crit review comments/);
    assert.match(built.prompt, /New comments \(id, location, body\):\n- r_b9b2b9/);
    assert.doesNotMatch(built.prompt, /c_0a0704/);
    assert.match(built.prompt, /do not pass --resolve/, "the rules travel with every round");
  });

  test("a reviewer reply after the agent's answer makes the comment a follow-up with the reply quoted", () => {
    const withFollowUp = comments().map((c) =>
      c.id === "c_0a0704" ? { ...c, replies: [...c.replies, reviewerReply] } : c,
    );
    const built = agentPrompt(withFollowUp, { agentName: "Agent", earlier: new Map([["c_0a0704", 1]]), round: 3 });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.match(built.prompt, /^Round 3 of/);
    assert.match(
      built.prompt,
      /the reviewer replied again:\n- c_0a0704 \(src\/auth\.ts:2\) \[2 earlier replies\]: Handle empty user names explicitly\n {4}latest reply \(Reviewer\): Still fails for a name of spaces/,
    );
  });

  test("a comment handed off before with no reply at all comes back as still open", () => {
    const built = agentPrompt(comments(), { agentName: "Agent", earlier: new Map([["r_b9b2b9", 0]]), round: 2 });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.match(built.prompt, /Still open from the last round, no reply from you yet:\n- r_b9b2b9/);
    assert.match(built.prompt, /New comments \(id, location, body\):\n- c_cae1c3/);
  });

  test("when the agent answered every open comment the reviewer is up", () => {
    const only = comments().filter((c) => c.id === "c_0a0704");
    const built = agentPrompt(only, { agentName: "Agent", earlier: new Map([["c_0a0704", 0]]), round: 2 });
    assert.deepEqual(built, { kind: "awaiting-reviewer", ids: ["c_0a0704"] });
  });

  test("Ask Agent on an answered comment hands it over again with the agent's own reply quoted", () => {
    const built = agentPrompt(comments(), {
      agentName: "Agent",
      onlyId: "c_0a0704",
      earlier: new Map([["c_0a0704", 1]]),
      round: 2,
    });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.deepEqual(built.ids, ["c_0a0704"]);
    assert.match(built.prompt, /although you replied:\n- c_0a0704[^\n]*\n {4}latest reply \(Agent\): Added a guard/);
  });

  test("an empty earlier map is the first round, whatever the round number says", () => {
    const built = agentPrompt(comments(), { agentName: "Agent", earlier: new Map(), round: 5 });
    assert.equal(built.kind, "ok");
    if (built.kind !== "ok") return;
    assert.match(built.prompt, /^Address the unresolved crit review comments/);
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

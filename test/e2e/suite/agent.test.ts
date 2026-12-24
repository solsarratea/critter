import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { critOnPath, waitFor } from "../../helpers/main";
import { agentTerminals, api, clearComments, config, crit, git, workspace } from "../helpers";

const FAKE_AGENT = `#!/bin/sh
{ printf 'RUN\\n'; for arg in "$@"; do printf 'ARG %s\\n' "$arg"; done; } >> "$0.log"
exit 0
`;
const POINTER =
  /^Read \.crit\/agent\/prompt\/prompt-\d+-[a-f0-9]{16}\.md in this repository and follow the instructions in it\.$/;

function reviewerTerminal(): { readonly terminal: vscode.Terminal; readonly input: string[] } {
  const input: string[] = [];
  const write = new vscode.EventEmitter<string>();
  const terminal = vscode.window.createTerminal({
    name: "reviewer agent",
    pty: {
      onDidWrite: write.event,
      open: () => write.fire("agent> "),
      close: () => write.dispose(),
      handleInput: (data: string) => input.push(data),
    },
  });
  return { terminal, input };
}

suite("Step 9: address comments with an agent", function () {
  this.timeout(40_000);
  let dir = "";
  let fake = "";
  const opened: vscode.Terminal[] = [];
  const reviewer = (): ReturnType<typeof reviewerTerminal> => {
    const made = reviewerTerminal();
    opened.push(made.terminal);
    return made;
  };
  const toTerminal = (terminal: vscode.Terminal) => ({ kind: "terminal", terminal }) as const;
  const runs = (): string[][] => {
    if (!fs.existsSync(`${fake}.log`)) return [];
    const all: string[][] = [];
    for (const line of fs.readFileSync(`${fake}.log`, "utf8").split("\n")) {
      if (line === "RUN") all.push([]);
      else if (line.startsWith("ARG ")) all[all.length - 1]?.push(line.slice(4));
    }
    return all;
  };
  const addComment = async (body: string): Promise<string> => {
    const before = new Set(
      api()
        .threads()
        .map((t) => t.id),
    );
    await crit("comment", "--author", "Reviewer", "agent.ts:1", body);
    await waitFor(() => api().threads().length === before.size + 1, 3000, `thread of "${body}"`);
    return (
      api()
        .threads()
        .find((t) => !before.has(t.id))?.id ?? ""
    );
  };
  const reply = async (id: string, author: string, body: string): Promise<void> => {
    const items =
      api()
        .threads()
        .find((t) => t.id === id)?.items ?? 0;
    await crit("comment", "--author", author, "--reply-to", id, "--path", "agent.ts", body);
    await waitFor(
      () =>
        api()
          .threads()
          .find((t) => t.id === id)?.items ===
        items + 1,
      3000,
      `reply of ${author}`,
    );
  };

  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "agent.ts"), "var z = 0;\n");
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "critter-fake-agent-"));
    fake = path.join(dir, "agent");
    fs.writeFileSync(fake, FAKE_AGENT, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "interactive"), "#!/bin/sh\nexec cat\n", { mode: 0o755 });
    await config().update("agentName", "Test Agent", vscode.ConfigurationTarget.Global);
  });
  suiteTeardown(async () => {
    if (!critOnPath()) return;
    await config().update("agentName", undefined, vscode.ConfigurationTarget.Global);
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });
  setup(async () => {
    await config().update("agentExecutable", path.join(dir, "interactive"), vscode.ConfigurationTarget.Global);
  });
  teardown(async () => {
    fs.rmSync(`${fake}.log`, { force: true });
    await config().update("agentExecutable", undefined, vscode.ConfigurationTarget.Global);
    await config().update("agentArgs", undefined, vscode.ConfigurationTarget.Global);
    const closing = [...opened.splice(0), ...agentTerminals()];
    for (const terminal of closing) terminal.dispose();
    await waitFor(() => closing.every((t) => !vscode.window.terminals.includes(t)), 5000, "terminals closed");
    await clearComments();
  });

  test("with no unresolved comments nothing is copied or run", async () => {
    await vscode.env.clipboard.writeText("kept");
    const outcome = await api().addressComments(undefined, { kind: "start" });
    assert.equal(outcome.kind, "no-comments");
    assert.equal(agentTerminals().length, 0);
    assert.equal(await vscode.env.clipboard.readText(), "kept");
  });

  test("an existing terminal gets no input: Critter copies the pointer and the reviewer pastes it", async () => {
    await crit("comment", "--author", "Reviewer", "agent.ts:1", "Use const");
    await crit("comment", "--author", "Reviewer", "Overall: add tests");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const { terminal, input } = reviewer();
    const outcome = await api().addressComments(undefined, toTerminal(terminal));
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.equal(outcome.delivery, "copied");
    assert.equal(outcome.ids.length, 2);
    assert.match(outcome.prompt, /agent\.ts:1\): Use const/);
    assert.match(outcome.prompt, /--author 'Test Agent'/);
    const pointer = await vscode.env.clipboard.readText();
    assert.match(pointer, POINTER);
    const written = fs.readFileSync(path.join(workspace(), pointer.split(" ")[1] ?? ""), "utf8");
    assert.equal(written, outcome.prompt, "the prompt reaches the agent through a file, not the terminal");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(input, [], "no text and no Enter go to the terminal");
    assert.equal(agentTerminals().length, 0);

    const again = await api().addressComments();
    assert.equal(again.kind === "ok" && again.delivery, "copied", "the folder keeps its terminal");
    if (again.kind !== "ok") return;
    assert.deepEqual(again.ids, outcome.ids, "a copy marks nothing as answered");
    assert.notEqual(await vscode.env.clipboard.readText(), pointer, "each request writes a new prompt file");
    assert.deepEqual(input, []);
  });

  test("a terminal closed during selection leaves the clipboard unchanged", async () => {
    await addComment("Use const");
    const { terminal } = reviewer();
    terminal.dispose();
    await waitFor(() => !vscode.window.terminals.includes(terminal), 5000, "terminal closed");
    const before = await vscode.env.clipboard.readText();
    const result = await api().addressComments(undefined, toTerminal(terminal));
    assert.equal(result.kind, "failed");
    assert.equal(await vscode.env.clipboard.readText(), before);
  });

  test("a closed terminal needs a new choice, and its close sends nothing", async () => {
    await addComment("Use const");
    const { terminal } = reviewer();
    const first = await api().addressComments(undefined, toTerminal(terminal));
    assert.equal(first.kind === "ok" && first.delivery, "copied");
    terminal.dispose();
    await waitFor(() => !vscode.window.terminals.includes(terminal), 5000, "terminal closed");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(agentTerminals().length, 0, "the close starts no agent");
    const next = await api().addressComments(undefined, { kind: "start" });
    assert.equal(next.kind === "ok" && next.delivery, "launched", "the answer counts only when Critter asks again");
  });

  test("a new agent starts in a new terminal, and the next request copies for that terminal", async () => {
    await addComment("Use const");
    const outcome = await api().addressComments(undefined, { kind: "start" });
    assert.equal(outcome.kind === "ok" && outcome.delivery, "launched", JSON.stringify(outcome));
    await waitFor(() => agentTerminals().length === 1, 3000, "agent terminal");
    const options = agentTerminals()[0]?.creationOptions as vscode.TerminalOptions | undefined;
    assert.equal(options?.env?.CRIT_PLAN_REVIEW, "off", "the plan hook of crit stays out of the browser");
    const next = await api().addressComments();
    assert.equal(next.kind === "ok" && next.delivery, "copied");
    assert.equal(agentTerminals().length, 1, "no second agent starts");
  });

  test("an agent program gets its arguments and then the pointer as one argument, with no shell", async () => {
    await config().update("agentExecutable", fake, vscode.ConfigurationTarget.Global);
    await config().update("agentArgs", ["--model", "a b"], vscode.ConfigurationTarget.Global);
    await addComment("Use const");
    const outcome = await api().addressComments(undefined, { kind: "start" });
    assert.equal(outcome.kind === "ok" && outcome.delivery, "launched", JSON.stringify(outcome));
    await waitFor(() => runs().length === 1, 5000, "the run of the agent");
    const [model, value, pointer, ...rest] = runs()[0] ?? [];
    assert.deepEqual([model, value], ["--model", "a b"]);
    assert.match(pointer ?? "", POINTER);
    assert.deepEqual(rest, []);
  });

  test("a program that is not found fails with a message, and the feedback stays for a retry", async () => {
    await config().update("agentExecutable", path.join(dir, "no-such-agent"), vscode.ConfigurationTarget.Global);
    await addComment("Use const");
    const missing = await api().addressComments(undefined, { kind: "start" });
    assert.ok(missing.kind === "failed", JSON.stringify(missing));
    assert.match(missing.message, /cannot find the agent program/);
    assert.equal(agentTerminals().length, 0);
    await config().update("agentExecutable", fake, vscode.ConfigurationTarget.Global);
    const retry = await api().addressComments(undefined, { kind: "start" });
    assert.equal(retry.kind === "ok" && retry.ids.length, 1);
    await waitFor(() => runs().length === 1, 5000, "the run of the agent");
  });

  test("the batch follows the replies in crit: answered threads wait for the reviewer, resolved ones stay out", async () => {
    const a = await addComment("Comment A");
    const b = await addComment("Comment B");
    const c = await addComment("Comment C");
    const { terminal } = reviewer();
    const first = await api().addressComments(undefined, toTerminal(terminal));
    assert.deepEqual(first.kind === "ok" && first.ids, [a, b, c]);
    await reply(a, "Test Agent", "Done");
    const second = await api().addressComments();
    assert.deepEqual(second.kind === "ok" && second.ids, [b, c], "the thread with no agent reply comes back");
    await reply(a, "Reviewer", "Also rename it");
    await api().setResolved(c, true);
    await waitFor(
      () =>
        api()
          .threads()
          .find((t) => t.id === c)?.resolved === true,
      3000,
      "resolved thread",
    );
    const third = await api().addressComments();
    assert.equal(third.kind, "ok", JSON.stringify(third));
    if (third.kind !== "ok") return;
    assert.deepEqual(third.ids, [a, b], "the reviewer follow-up returns, the resolved thread does not");
    assert.match(third.prompt, /latest reply \(Reviewer\): Also rename it/);
    await reply(b, "Test Agent", "Done");
    await reply(a, "Test Agent", "Renamed");
    const fourth = await api().addressComments();
    assert.equal(fourth.kind, "awaiting-reviewer", JSON.stringify(fourth));
    const asked = await api().addressComments(a);
    assert.deepEqual(asked.kind === "ok" && asked.ids, [a], "Ask Agent sends an answered thread again");
  });

  test("open comments on a deleted file are resolved and do not block the hand-off", async () => {
    const doomed = path.join(workspace(), "doomed.ts");
    fs.writeFileSync(doomed, "var gone = 0;\n");
    await crit("comment", "--author", "Reviewer", "doomed.ts:1", "Delete this file");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    fs.rmSync(doomed);
    const outcome = await api().addressComments();
    assert.equal(outcome.kind, "no-comments", JSON.stringify(outcome));
    const status = JSON.parse(await crit("status", "--json")) as { comments?: unknown };
    assert.deepEqual(status.comments, { resolved: 1, unresolved: 0 });
  });

  test("the comments of a file that git shows as renamed follow it at the hand-off", async () => {
    fs.writeFileSync(path.join(workspace(), "before.ts"), "var kept = 0;\nvar more = 1;\nvar last = 2;\n");
    git("add", "before.ts");
    git("commit", "-qm", "rename base");
    await vscode.commands.executeCommand("crit.loadComments");
    await crit("comment", "--author", "Reviewer", "before.ts:1", "Use const");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    git("mv", "before.ts", "after.ts");
    const outcome = await api().addressComments(undefined, toTerminal(reviewer().terminal));
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.match(outcome.prompt, /\(after\.ts:1\): Use const/);
    await waitFor(() => api().threads()[0]?.path === "after.ts", 3000, "thread on the new path");
    assert.equal(api().threads().length, 1);
  });

  test("a single comment can be handed over by id", async () => {
    await crit("comment", "--author", "Reviewer", "agent.ts:1", "Rename z");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    const outcome = await api().addressComments(id, toTerminal(reviewer().terminal));
    assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
    if (outcome.kind !== "ok") return;
    assert.deepEqual(outcome.ids, [id]);
    assert.match(outcome.prompt, /Address this crit review comment/);
  });
});

import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, clearComments, crit, workspace } from "../helpers";

suite("Step 6: reply and reply-and-resolve", () => {
  const listedAll = async (): Promise<Array<{ id: string; resolved?: boolean; replies?: Array<{ body: string }> }>> =>
    JSON.parse(await crit("comments", "--json", "--all"));

  suiteSetup(function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "reply.ts"), "let n = 0;\n");
  });
  teardown(async () => {
    await clearComments();
  });

  test("a reply is written under the comment and shows in the thread", async () => {
    await crit("comment", "--author", "Reviewer", "reply.ts:1", "Use const");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    const outcome = await api().reply(id, "Changed to `const`", false);
    assert.deepEqual(outcome, { kind: "ok", id, resolve: false });
    const listed = await listedAll();
    assert.deepEqual(
      listed[0]?.replies?.map((r) => r.body),
      ["Changed to `const`"],
    );
    assert.equal(listed[0]?.resolved ?? false, false);
    await waitFor(() => api().threads()[0]?.items === 2, 3000, "reply rendered");
  });

  test("reply-and-resolve resolves the comment in crit and collapses the thread", async () => {
    await crit("comment", "--author", "Reviewer", "reply.ts:1", "Rename n");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    const outcome = await api().reply(id, "Renamed", true);
    assert.deepEqual(outcome, { kind: "ok", id, resolve: true });
    const listed = await listedAll();
    assert.equal(listed[0]?.resolved, true);
    await waitFor(() => api().threads()[0]?.resolved === true, 3000, "thread resolved");
  });

  test("an unknown comment id is refused without calling crit", async () => {
    const outcome = await api().reply("c_nope", "x", false);
    assert.equal(outcome.kind, "unknown-thread");
  });
});

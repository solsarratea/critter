import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, clearComments, crit, workspace } from "../helpers";

type Listed = {
  id: string;
  body: string;
  anchor?: string;
  resolved?: boolean;
  resolved_round?: number;
  replies?: Array<{ id: string; body: string }>;
};

suite("Edit a comment from the editor", () => {
  const listedAll = async (): Promise<Listed[]> => JSON.parse(await crit("comments", "--json", "--all"));

  suiteSetup(function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "edit.ts"), "let n = 0;\n");
  });
  teardown(async () => {
    await clearComments();
  });

  test("edited comment and reply bodies land in crit; the anchor survives; unknown ids are refused", async () => {
    await crit("comment", "--author", "Reviewer", "edit.ts:1", "Use const");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    await api().reply(id, "Renamed", false);
    await waitFor(() => api().threads()[0]?.items === 2, 3000, "reply rendered");
    const before = (await listedAll())[0];

    assert.deepEqual(await api().editComment(id, "Use `const` here"), { kind: "ok", id });
    assert.equal((await api().editComment(before?.replies?.[0]?.id ?? "", "Renamed to `count`")).kind, "ok");
    assert.equal((await api().editComment("c_nope", "x")).kind, "unknown-comment");

    const after = (await listedAll())[0];
    assert.equal(after?.body, "Use `const` here");
    assert.equal(after?.replies?.[0]?.body, "Renamed to `count`");
    assert.equal(after?.anchor, before?.anchor);
    await waitFor(() => api().threads()[0]?.items === 2, 3000, "thread re-rendered");
  });

  test("a CLI reply and a concurrent editor edit both survive", async () => {
    await crit("comment", "--author", "Reviewer", "edit.ts:1", "Use const");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    const [reply, edit] = await Promise.all([api().reply(id, "Done", false), api().editComment(id, "Use const here")]);
    assert.equal(reply.kind, "ok");
    assert.equal(edit.kind, "ok");
    const saved = (await listedAll()).find((c) => c.id === id);
    assert.equal(saved?.body, "Use const here");
    assert.equal(saved?.replies?.[0]?.body, "Done");
  });

  test("resolve, un-resolve and delete land in crit", async () => {
    await crit("comment", "--author", "Reviewer", "edit.ts:1", "Drop n");
    await waitFor(() => api().threads().length === 1, 3000, "thread");
    const id = api().threads()[0]?.id ?? "";
    await api().reply(id, "Dropped", false);
    await waitFor(() => api().threads()[0]?.items === 2, 3000, "reply rendered");

    assert.equal((await api().setResolved(id, true)).kind, "ok");
    let listed = (await listedAll())[0];
    assert.equal(listed?.resolved, true);
    assert.ok((listed?.resolved_round ?? 0) >= 1, "resolved_round stamped");
    await waitFor(() => api().threads()[0]?.resolved === true, 3000, "thread resolved");

    assert.equal((await api().setResolved(id, false)).kind, "ok");
    listed = (await listedAll())[0];
    assert.equal(listed?.resolved ?? false, false);
    await waitFor(() => api().threads()[0]?.resolved === false, 3000, "thread reopened");

    const replyId = listed?.replies?.[0]?.id ?? "";
    assert.equal((await api().deleteComment(replyId)).kind, "ok");
    assert.deepEqual((await listedAll())[0]?.replies ?? [], []);
    await waitFor(() => api().threads()[0]?.items === 1, 3000, "reply gone from the thread");

    assert.equal((await api().deleteComment(id)).kind, "ok");
    assert.deepEqual(await listedAll(), []);
    await waitFor(() => api().threads().length === 0, 3000, "thread disposed");
  });
});

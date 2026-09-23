import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, clearComments, crit, workspace } from "../helpers";

type Listed = { id: string; body: string; anchor?: string; replies?: Array<{ id: string; body: string }> };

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

    assert.deepEqual(await api().editComment(id, "Use `const` here"), { kind: "ok", id, via: "file" });
    assert.equal((await api().editComment(before?.replies?.[0]?.id ?? "", "Renamed to `count`")).kind, "ok");
    assert.equal((await api().editComment("c_nope", "x")).kind, "unknown-comment");

    const after = (await listedAll())[0];
    assert.equal(after?.body, "Use `const` here");
    assert.equal(after?.replies?.[0]?.body, "Renamed to `count`");
    assert.equal(after?.anchor, before?.anchor);
    await waitFor(() => api().threads()[0]?.items === 2, 3000, "thread re-rendered");
  });
});

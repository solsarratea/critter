import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { critOnPath, waitFor } from "../../helpers/main";
import { api, clearComments, crit, workspace } from "../helpers";

suite("Step 7: status bar", () => {
  suiteSetup(function () {
    if (!critOnPath()) this.skip();
    fs.writeFileSync(path.join(workspace(), "status.ts"), "let s = 1;\n");
  });
  teardown(async () => {
    await clearComments();
  });

  test("counts follow comments and resolutions live", async () => {
    await waitFor(() => api().statusBarText().includes("no review"), 3000, "no-review text");
    await crit("comment", "--author", "Reviewer", "status.ts:1", "Rename s");
    await waitFor(() => api().statusBarText().includes("1 open"), 3000, "one open");
    const id = api().threads()[0]?.id ?? "";
    await crit("comment", "--reply-to", id, "--path", "status.ts", "--resolve", "Done");
    await waitFor(() => api().statusBarText().includes("0 open"), 3000, "resolved");
    assert.match(api().statusBarText(), /round 1/);
  });
});

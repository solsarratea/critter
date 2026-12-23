import * as assert from "node:assert/strict";
import { agentExecutable, findExecutable } from "../../src/crit/agentLaunch";

suite("agent launch", () => {
  test("defaults to claude and preserves legacy bare program names", () => {
    assert.equal(agentExecutable(""), "claude");
    assert.equal(agentExecutable("", " codex "), "codex");
    assert.equal(agentExecutable("", "my-agent"), "my-agent");
  });

  test("legacy shell syntax requires migration to a separate program and arguments", () => {
    for (const command of ["claude --model opus", "a|b", "cd sub && claude", "a;b"]) {
      assert.equal(agentExecutable("", command), undefined);
    }
    assert.equal(agentExecutable("/My Tools/agent", "claude --model opus"), "/My Tools/agent");
  });

  test("a bare name is found through PATH, a path is used as it is", () => {
    const files = new Set(["/usr/bin/claude", "/repo/tools/agent"]);
    const isFile = (file: string): boolean => files.has(file);
    const env = { PATH: "/nowhere::/usr/bin" };
    assert.equal(findExecutable("claude", env, "/repo", isFile, "linux"), "/usr/bin/claude");
    assert.equal(findExecutable("codex", env, "/repo", isFile, "linux"), undefined);
    assert.equal(findExecutable("claude", {}, "/repo", isFile, "linux"), undefined);
    assert.equal(findExecutable("./tools/agent", env, "/repo", isFile, "linux"), "/repo/tools/agent");
    assert.equal(findExecutable("/usr/bin/claude", { PATH: "" }, "/repo", isFile, "linux"), "/usr/bin/claude");
  });

  test("a relative PATH entry never supplies the program", () => {
    const everywhere = (): boolean => true;
    const env = { PATH: ".:node_modules/.bin:/usr/bin" };
    assert.equal(findExecutable("claude", env, "/repo", everywhere, "linux"), "/usr/bin/claude");
    assert.equal(findExecutable("claude", { PATH: "." }, "/repo", everywhere, "linux"), undefined);
  });

  test("on Windows a bare name gets the extensions of PATHEXT", () => {
    const isFile = (file: string): boolean => file === "C:\\tools\\claude.cmd";
    const env = { PATH: "C:\\Windows;C:\\tools", PATHEXT: ".EXE;.cmd" };
    assert.equal(findExecutable("claude", env, "C:\\repo", isFile, "win32"), "C:\\tools\\claude.cmd");
    assert.equal(findExecutable("claude", { PATH: "C:\\tools" }, "C:\\repo", isFile, "win32"), undefined);
  });
});

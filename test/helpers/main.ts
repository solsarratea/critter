// Shared test helpers. Nothing here imports the runtime `vscode` module, so the
// file is usable from unit tests, extension-host tests and scripts alike.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/** The folder holding package.json, found by walking up from `start`. Works from the
 *  source tree, from the compiled out/ tree, and inside the extension host, without
 *  relying on how deep the calling file sits. */
export function projectRoot(start: string = __dirname): string {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`no package.json found above ${start}`);
    dir = parent;
  }
}

const FIXTURES_DIR = path.join(projectRoot(), "test", "fixtures");

/** Polls until `predicate` is true or the timeout passes. No arbitrary sleeps in tests. */
export async function waitFor(predicate: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** True when a `crit` binary is on PATH in the test process. */
export function critOnPath(): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", ["crit"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Named `crit status --json` samples from test/fixtures/status.json, returned as the
 *  text the CLI would print so the parser is exercised end to end. */
export type StatusFixture = "withReview" | "noReview" | "ambiguous";

export function statusFixture(name: StatusFixture): string {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "status.json"), "utf8"));
  if (typeof raw !== "object" || raw === null || !(name in raw)) {
    throw new Error(`status.json has no fixture named ${name}`);
  }
  return JSON.stringify((raw as Record<string, unknown>)[name]);
}

/** `<publisher>.<name>` from package.json, so tests never hardcode the publisher. */
export function extensionId(): string {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(projectRoot(), "package.json"), "utf8"));
  if (typeof raw !== "object" || raw === null) throw new Error("package.json is not an object");
  const { publisher, name } = raw as Record<string, unknown>;
  if (typeof publisher !== "string" || typeof name !== "string")
    throw new Error("package.json needs string publisher and name");
  return `${publisher}.${name}`;
}

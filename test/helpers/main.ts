import { execFile, execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/** Nearest ancestor with a package.json. */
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

export async function waitFor(predicate: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export function critOnPath(): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", ["crit"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export type StatusFixture = "withReview" | "noReview" | "ambiguous";

export function statusFixture(name: StatusFixture): string {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "status.json"), "utf8"));
  if (typeof raw !== "object" || raw === null || !(name in raw)) {
    throw new Error(`status.json has no fixture named ${name}`);
  }
  return JSON.stringify((raw as Record<string, unknown>)[name]);
}

export function extensionId(): string {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(projectRoot(), "package.json"), "utf8"));
  if (typeof raw !== "object" || raw === null) throw new Error("package.json is not an object");
  const { publisher, name } = raw as Record<string, unknown>;
  if (typeof publisher !== "string" || typeof name !== "string")
    throw new Error("package.json needs string publisher and name");
  return `${publisher}.${name}`;
}

export function fixtureText(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");
}

/** Async on purpose: a sync spawn blocks the extension host. */
export function runCrit(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("crit", [...args], { cwd, encoding: "utf8" }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

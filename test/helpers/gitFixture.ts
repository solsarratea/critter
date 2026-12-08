import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// git reads its identity and its user config from these. The code under test starts git
// with the environment of this process, so the fixture sets them here and puts them back.
const GIT_ENV = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
] as const;

export interface TempRepo {
  readonly dir: string;
  git(...args: string[]): string;
  write(file: string, text: string): void;
  /** Stages all files and commits them. Returns the sha. */
  commit(message: string): string;
  dispose(): void;
}

/** A new git repository on branch `main` in its own temporary folder, with a fixed identity
 *  and no user or system git config. It never touches the folder of the developer. */
export function tempRepo(): TempRepo {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "critter-repo-"));
  // the real path: git prints it, and on macOS the temporary folder is behind a link
  const dir = path.join(fs.realpathSync(scratch), "repo");
  fs.mkdirSync(dir);
  const emptyConfig = path.join(scratch, "gitconfig");
  fs.writeFileSync(emptyConfig, "");
  const before = new Map(GIT_ENV.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: "Reviewer",
    GIT_AUTHOR_EMAIL: "r@example.com",
    GIT_COMMITTER_NAME: "Reviewer",
    GIT_COMMITTER_EMAIL: "r@example.com",
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: "1",
  });
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  try {
    git("init", "-q", "-b", "main");
  } catch (error: unknown) {
    restore(before);
    fs.rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
  return {
    dir,
    git,
    write(file, text) {
      const target = path.join(dir, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, text);
    },
    commit(message) {
      git("add", "-A");
      git("commit", "-q", "-m", message);
      return git("rev-parse", "HEAD");
    },
    dispose() {
      restore(before);
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

function restore(before: ReadonlyMap<string, string | undefined>): void {
  for (const [key, value] of before) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

export function lines(from: number, to: number): string {
  return Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}\n`).join("");
}

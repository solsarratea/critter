import * as fs from "node:fs";
import * as path from "node:path";
import type { Exec, Failed } from "./cli";
import { errorMessage } from "./errors";
import { isSafeRef } from "./gitBase";
import { type Hunk, parseUnifiedDiff, untrackedHunk } from "./hunkIndex";

async function git(exec: Exec, gitPath: string, cwd: string, args: readonly string[]): Promise<string | undefined> {
  try {
    const result = await exec(gitPath, args, { cwd, timeoutMs: 10_000 });
    return result.code === 0 ? result.stdout.trim() : undefined;
  } catch {
    return undefined;
  }
}

export interface DetectBaseOptions {
  readonly exec: Exec;
  readonly gitPath: string;
  readonly cwd: string;
  readonly preferredBranch?: string;
}

/** `tracksHead`: the base is HEAD itself, so it moves with every commit. `head` is HEAD's sha. */
export interface DetectedBase {
  readonly ref: string;
  readonly tracksHead: boolean;
  readonly head: string;
}

export type ReviewScope = "uncommitted" | "branch";

export function parseReviewScope(value: unknown): ReviewScope {
  return value === "branch" ? "branch" : "uncommitted";
}

export function chooseDiffBase(
  scope: ReviewScope,
  reviewBase: string | undefined,
  detected: DetectedBase | undefined,
): string | undefined {
  if (scope === "uncommitted") return detected?.head;
  const fromReview = reviewBase !== undefined && reviewBase !== "" && detected?.tracksHead !== true;
  return fromReview ? reviewBase : detected?.ref;
}

// crit's choice: merge base with the default branch, HEAD when already on it
export async function detectBase(options: DetectBaseOptions): Promise<DetectedBase | undefined> {
  const { exec, gitPath, cwd } = options;
  const head = await git(exec, gitPath, cwd, ["rev-parse", "--verify", "HEAD"]);
  if (head === undefined || head === "") return undefined;
  const atHead = { ref: head, tracksHead: true, head };
  const current = (await git(exec, gitPath, cwd, ["rev-parse", "--abbrev-ref", "HEAD"])) ?? "HEAD";
  const base =
    options.preferredBranch !== undefined && isSafeRef(options.preferredBranch)
      ? options.preferredBranch
      : await defaultBranch(exec, gitPath, cwd);
  if (base === undefined) return atHead;
  const baseShort = base.replace(/^origin\//, "");
  if (current === base || current === baseShort) return atHead;
  const mergeBase = await git(exec, gitPath, cwd, ["merge-base", "HEAD", base]);
  return mergeBase === undefined || mergeBase === "" ? atHead : { ref: mergeBase, tracksHead: false, head };
}

export async function headSha(exec: Exec, gitPath: string, cwd: string): Promise<string | undefined> {
  const sha = await git(exec, gitPath, cwd, ["rev-parse", "--verify", "HEAD"]);
  return sha === undefined || sha === "" ? undefined : sha;
}

/** Absolute path of HEAD's reflog, which git appends to on every commit, checkout and reset. */
export async function headLogPath(exec: Exec, gitPath: string, cwd: string): Promise<string | undefined> {
  const relative = await git(exec, gitPath, cwd, ["rev-parse", "--git-path", "logs/HEAD"]);
  return relative === undefined || relative === "" ? undefined : path.resolve(cwd, relative);
}

/** True for a git work tree whose HEAD points at no commit yet (a new `git init`). */
export async function hasNoCommits(exec: Exec, gitPath: string, cwd: string): Promise<boolean> {
  if ((await git(exec, gitPath, cwd, ["rev-parse", "--is-inside-work-tree"])) !== "true") return false;
  return (await headSha(exec, gitPath, cwd)) === undefined;
}

export type InitialCommitOutcome =
  | { readonly kind: "ok"; readonly sha: string }
  | { readonly kind: "has-commits" }
  | Failed;

/** Gives a repository with no commits an empty first commit. Plumbing, not `git commit`:
 *  the index and the working tree stay as they are, so staged files stay staged. */
export async function createInitialCommit(exec: Exec, gitPath: string, cwd: string): Promise<InitialCommitOutcome> {
  if (!(await hasNoCommits(exec, gitPath, cwd))) return { kind: "has-commits" };
  const message = "Initial commit";
  try {
    // the literal path: git maps it on Windows, where it cannot open the null device of Node
    const emptyTree = await exec(gitPath, ["hash-object", "-w", "-t", "tree", "/dev/null"], { cwd, timeoutMs: 10_000 });
    const tree = emptyTree.stdout.trim();
    if (emptyTree.code !== 0 || tree === "") return failedGit("hash-object", emptyTree.stderr);
    const commit = await exec(gitPath, ["commit-tree", tree, "-m", message], { cwd, timeoutMs: 10_000 });
    const sha = commit.stdout.trim();
    if (commit.code !== 0 || sha === "") return failedGit("commit-tree", commit.stderr);
    // the empty old value makes git refuse when HEAD got a commit in the meantime
    const moved = await exec(gitPath, ["update-ref", "-m", `commit (initial): ${message}`, "HEAD", sha, ""], {
      cwd,
      timeoutMs: 10_000,
    });
    return moved.code === 0 ? { kind: "ok", sha } : failedGit("update-ref", moved.stderr);
  } catch (error: unknown) {
    return { kind: "failed", message: errorMessage(error) };
  }
}

function failedGit(step: string, stderr: string): Failed {
  return { kind: "failed", message: `git ${step} failed: ${stderr.trim() || "no output"}` };
}

async function defaultBranch(exec: Exec, gitPath: string, cwd: string): Promise<string | undefined> {
  const originHead = await git(exec, gitPath, cwd, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]);
  if (originHead !== undefined && originHead !== "") return originHead;
  for (const candidate of ["main", "master"]) {
    if ((await git(exec, gitPath, cwd, ["rev-parse", "--verify", "-q", `refs/heads/${candidate}`])) !== undefined)
      return candidate;
  }
  return undefined;
}

export interface DiffHunksOptions {
  readonly exec: Exec;
  readonly gitPath: string;
  readonly cwd: string;
  readonly base: string;
  readonly head?: string;
}

export async function diffHunks(options: DiffHunksOptions): Promise<Hunk[] | undefined> {
  const { exec, gitPath, cwd, base, head } = options;
  if (!isSafeRef(base) || (head !== undefined && !isSafeRef(head))) return undefined;
  const range = head === undefined ? [base] : [`${base}..${head}`];
  const diff = await git(exec, gitPath, cwd, [
    "diff",
    "-U3",
    "--no-color",
    "--no-ext-diff",
    "--relative",
    ...range,
    "--",
  ]);
  if (diff === undefined) return undefined;
  const hunks = parseUnifiedDiff(diff);
  if (head === undefined) {
    const untracked = (await git(exec, gitPath, cwd, ["ls-files", "--others", "--exclude-standard"])) ?? "";
    for (const file of untracked.split("\n").filter((f) => f !== "")) {
      hunks.push(untrackedHunk(file, countLines(path.join(cwd, file))));
    }
  }
  return hunks;
}

export async function renamedPaths(
  exec: Exec,
  gitPath: string,
  cwd: string,
  base: string,
): Promise<{ from: string; to: string }[]> {
  if (!isSafeRef(base)) return [];
  const args = ["diff", "-M", "-z", "--name-status", "--diff-filter=R", "--no-ext-diff", "--relative", base, "--"];
  try {
    const result = await exec(gitPath, args, { cwd, timeoutMs: 10_000 });
    if (result.code !== 0) return [];
    const fields = result.stdout.split("\0");
    const renames: { from: string; to: string }[] = [];
    for (let i = 0; i + 2 < fields.length; i += 3) {
      const [status = "", from = "", to = ""] = fields.slice(i, i + 3);
      if (status.startsWith("R") && from !== "" && to !== "") renames.push({ from, to });
    }
    return renames;
  } catch {
    return [];
  }
}

// larger untracked files are not read; they count as one line
const MAX_COUNTED_BYTES = 1024 * 1024;

function countLines(file: string): number {
  try {
    if (fs.statSync(file).size > MAX_COUNTED_BYTES) return 1;
    const text = fs.readFileSync(file, "utf8");
    if (text === "") return 0;
    return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  } catch {
    return 0;
  }
}

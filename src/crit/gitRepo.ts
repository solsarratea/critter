import type { Exec } from "./cli";

/** Runs one git command in `cwd`; undefined on any failure. */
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
  /** Overrides detection, like crit's `--base-branch`. */
  readonly preferredBranch?: string;
}

/** The commit a review of the current branch is measured against, the way crit picks it:
 *  the merge base with the default branch, or HEAD when already on it. Undefined outside
 *  a repo with commits. */
export async function detectBase(options: DetectBaseOptions): Promise<string | undefined> {
  const { exec, gitPath, cwd } = options;
  const head = await git(exec, gitPath, cwd, ["rev-parse", "--verify", "HEAD"]);
  if (head === undefined || head === "") return undefined;
  const current = (await git(exec, gitPath, cwd, ["rev-parse", "--abbrev-ref", "HEAD"])) ?? "HEAD";
  const base =
    options.preferredBranch !== undefined && options.preferredBranch !== ""
      ? options.preferredBranch
      : await defaultBranch(exec, gitPath, cwd);
  if (base === undefined) return head;
  const baseShort = base.replace(/^origin\//, "");
  if (current === base || current === baseShort) return head;
  const mergeBase = await git(exec, gitPath, cwd, ["merge-base", "HEAD", base]);
  return mergeBase === undefined || mergeBase === "" ? head : mergeBase;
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

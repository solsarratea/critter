import { execFile, execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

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

export function runCrit(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("crit", [...args], { cwd, encoding: "utf8" }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

export async function ingestStory(cwd: string, chapterFiles: readonly string[], title = "Test story"): Promise<string> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "crit-story-"));
  const prep = path.join(scratch, "prep.txt");
  await runCrit(cwd, ["story", "--prep", prep]);
  const refs = [...fs.readFileSync(prep, "utf8").matchAll(/^--- \(([^,]+), (\d+)\)/gm)].map((m) => ({
    file_path: m[1] ?? "",
    old_start: Number(m[2]),
  }));
  const inChapter = (r: { file_path: string }): boolean => chapterFiles.includes(r.file_path);
  const story = {
    prologue: { title, overview: "Synthetic story for tests.", key_changes: ["Edits"], risks: ["None"], diagram: "" },
    chapters: [
      { id: "ch1", title: "Edits", summary: "The edited files.", hunk_refs: refs.filter(inChapter), diagram: "" },
    ],
    support: [{ hunk_refs: refs.filter((r) => !inChapter(r)), reason: "other files" }],
  };
  const storyFile = path.join(scratch, "story.json");
  fs.writeFileSync(storyFile, JSON.stringify(story));
  await runCrit(cwd, ["story", "--story-file", storyFile, "--no-open"]);
  return scratch;
}

export async function prepareStoryWorkspace(cwd: string, name: string, title: string): Promise<string> {
  const file = path.join(cwd, `${name}.txt`);
  const git = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.email=r@example.com", "-c", "user.name=Reviewer", ...args], {
      cwd,
      encoding: "utf8",
    });
  fs.writeFileSync(file, "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\n");
  git("add", "-A");
  git("commit", "-qm", `${name} base`);
  fs.writeFileSync(file, "a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\nL\n");
  return ingestStory(cwd, [`${name}.txt`], title);
}

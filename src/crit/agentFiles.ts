import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export const AGENT_DIR = ".crit/agent";

// Sandboxed agents (claude -p) read and write only inside the repo; the folder's own
// .gitignore keeps these files out of git and out of crit's story prep.
export function agentFileDir(repoRoot: string, purpose: string, staleFiles: readonly string[] = []): string {
  const root = path.join(repoRoot, ...AGENT_DIR.split("/"));
  const dir = path.join(root, purpose);
  for (const part of [path.dirname(root), root, dir]) {
    if (isSymlink(part)) throw new Error(`${path.relative(repoRoot, part)} is a symbolic link; not writing through it`);
  }
  fs.mkdirSync(dir, { recursive: true });
  writeAgentFile(root, ".gitignore", "*\n");
  for (const file of staleFiles) fs.rmSync(path.join(dir, file), { force: true });
  return dir;
}

/** Replaces `name` in `dir`; an existing symlink is removed, not written through. */
export function writeAgentFile(dir: string, name: string, content: string): void {
  const file = path.join(dir, name);
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, content, { flag: "wx" });
}

function isSymlink(file: string): boolean {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

const PROMPT_PURPOSE = "prompt";
const PROMPT_KEEP_MS = 24 * 60 * 60 * 1000;

export function writeAgentPrompt(repoRoot: string, prompt: string, now: number = Date.now()): string {
  const dir = agentFileDir(repoRoot, PROMPT_PURPOSE);
  for (const file of fs.readdirSync(dir)) {
    if (!/^prompt-\d+(?:-[a-f0-9]{16})?\.md$/.test(file)) continue;
    const full = path.join(dir, file);
    const stat = fs.lstatSync(full);
    // rmSync throws on a folder, and a repository can commit one here
    if (stat.isFile() && now - stat.mtimeMs > PROMPT_KEEP_MS) fs.rmSync(full, { force: true });
  }
  const name = `prompt-${now}-${randomBytes(8).toString("hex")}.md`;
  fs.writeFileSync(path.join(dir, name), prompt, { flag: "wx", mode: 0o600 });
  return agentFilePath(PROMPT_PURPOSE, name);
}

export function agentFilePath(purpose: string, file: string): string {
  return `${AGENT_DIR}/${purpose}/${file}`;
}

import * as fs from "node:fs";
import * as path from "node:path";

export const AGENT_DIR = ".crit/agent";

// Sandboxed agents (claude -p) read and write only inside the repo; the folder's own
// .gitignore keeps these files out of git and out of crit's story prep.
export function agentFileDir(repoRoot: string, purpose: string, staleFiles: readonly string[] = []): string {
  const root = path.join(repoRoot, ...AGENT_DIR.split("/"));
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, ".gitignore"), "*\n");
  const dir = path.join(root, purpose);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of staleFiles) fs.rmSync(path.join(dir, file), { force: true });
  return dir;
}

export function agentFilePath(purpose: string, file: string): string {
  return `${AGENT_DIR}/${purpose}/${file}`;
}

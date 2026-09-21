type HunkStatus = "modified" | "added" | "deleted" | "renamed";

export interface Hunk {
  readonly path: string;
  readonly oldStart: number;
  readonly oldLength: number;
  readonly newStart: number;
  readonly newLength: number;
  readonly status: HunkStatus;
}

export class HunkIndex {
  private readonly byKey = new Map<string, Hunk>();
  private readonly byPath = new Map<string, Hunk[]>();

  constructor(hunks: readonly Hunk[]) {
    for (const hunk of hunks) {
      this.byKey.set(key(hunk.path, hunk.oldStart), hunk);
      const list = this.byPath.get(hunk.path) ?? [];
      list.push(hunk);
      this.byPath.set(hunk.path, list);
    }
  }

  get size(): number {
    return this.byKey.size;
  }

  // exact id, else the hunk whose old range contains it (context-width differences)
  resolve(path: string, oldStart: number): Hunk | undefined {
    const exact = this.byKey.get(key(path, oldStart));
    if (exact !== undefined) return exact;
    return this.byPath
      .get(path)
      ?.find((h) => h.oldStart <= oldStart && oldStart < h.oldStart + Math.max(1, h.oldLength));
  }

  hunksOf(path: string): readonly Hunk[] {
    return this.byPath.get(path) ?? [];
  }
}

function key(path: string, oldStart: number): string {
  return `${path}|${oldStart}`;
}

const FILE_HEADER = /^diff --git a\/(.+?) b\/(.+)$/;
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseUnifiedDiff(text: string): Hunk[] {
  const hunks: Hunk[] = [];
  let path: string | undefined;
  let status: HunkStatus = "modified";
  for (const line of text.split("\n")) {
    const file = FILE_HEADER.exec(line);
    if (file !== null) {
      path = file[2];
      status = file[1] === file[2] ? "modified" : "renamed";
      continue;
    }
    if (line.startsWith("--- /dev/null")) status = "added";
    else if (line.startsWith("+++ /dev/null")) status = "deleted";
    const hunk = HUNK_HEADER.exec(line);
    if (hunk === null || path === undefined) continue;
    hunks.push({
      path,
      oldStart: Number(hunk[1]),
      oldLength: hunk[2] === undefined ? 1 : Number(hunk[2]),
      newStart: Number(hunk[3]),
      newLength: hunk[4] === undefined ? 1 : Number(hunk[4]),
      status,
    });
  }
  return hunks;
}

export function untrackedHunk(path: string, lineCount: number): Hunk {
  return { path, oldStart: 0, oldLength: 0, newStart: 1, newLength: lineCount, status: "added" };
}

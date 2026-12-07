type HunkStatus = "modified" | "added" | "deleted" | "renamed";

export interface Hunk {
  readonly path: string;
  readonly oldStart: number;
  readonly oldLength: number;
  readonly newStart: number;
  readonly newLength: number;
  readonly status: HunkStatus;
  readonly changeStart?: number;
  readonly changeLength?: number;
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
  let body = { line: 0, oldLeft: 0, newLeft: 0, first: 0 };
  const changed = (): void => {
    const hunk = hunks[hunks.length - 1];
    if (hunk === undefined) return;
    if (body.first === 0) body.first = body.line;
    hunks[hunks.length - 1] = { ...hunk, changeStart: body.first, changeLength: body.line - body.first + 1 };
  };
  for (const line of text.split("\n")) {
    if (!/^[ +\-\\]|^$/.test(line)) body.oldLeft = body.newLeft = 0;
    if (body.oldLeft > 0 || body.newLeft > 0) {
      if (line.startsWith("+")) {
        changed();
        body.line++;
        body.newLeft--;
      } else if (line.startsWith("-")) {
        changed();
        body.oldLeft--;
      } else if (!line.startsWith("\\")) {
        body.line++;
        body.oldLeft--;
        body.newLeft--;
      }
      continue;
    }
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
    const oldLength = hunk[2] === undefined ? 1 : Number(hunk[2]);
    const newLength = hunk[4] === undefined ? 1 : Number(hunk[4]);
    body = { line: Number(hunk[3]), oldLeft: oldLength, newLeft: newLength, first: 0 };
    hunks.push({
      path,
      oldStart: Number(hunk[1]),
      oldLength,
      newStart: Number(hunk[3]),
      newLength,
      status,
    });
  }
  return hunks;
}

export function untrackedHunk(path: string, lineCount: number): Hunk {
  return { path, oldStart: 0, oldLength: 0, newStart: 1, newLength: lineCount, status: "added" };
}

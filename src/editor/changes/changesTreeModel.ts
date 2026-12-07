import type { Hunk } from "../../crit/hunkIndex";
import type { ReviewFile } from "../../crit/reviewFile";
import { Walk } from "../walk";

export interface ChangedFile {
  readonly path: string;
  readonly status: Hunk["status"];
  readonly hunks: number;
  readonly openComments: number;
}

export function changesTreeModel(
  hunks: readonly Hunk[] | undefined,
  review: ReviewFile | undefined,
): readonly ChangedFile[] {
  return hunksByPath(hunks ?? []).map(([path, list]) => ({
    path,
    status: list[0]?.status ?? "modified",
    hunks: list.length,
    openComments: review?.comments.filter((c) => !c.resolved && c.path === path).length ?? 0,
  }));
}

function hunksByPath(hunks: readonly Hunk[]): readonly (readonly [string, readonly Hunk[]])[] {
  const byPath = new Map<string, Hunk[]>();
  for (const hunk of hunks) byPath.set(hunk.path, [...(byPath.get(hunk.path) ?? []), hunk]);
  return [...byPath.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function describeChange(file: ChangedFile): string {
  const parts: string[] = [file.status, `${file.hunks} hunk${file.hunks === 1 ? "" : "s"}`];
  if (file.openComments > 0) parts.push(`${file.openComments} open`);
  return parts.join(" · ");
}

export interface ChangeStop {
  readonly fileIndex: number;
  readonly fileCount: number;
  readonly hunkIndex: number;
  readonly hunkCount: number;
  readonly hunk: Hunk;
}

export interface Cursor {
  readonly path: string;
  readonly line: number;
}

export function changesWalk(hunks: readonly Hunk[] | undefined): Walk<ChangeStop> {
  const files = hunksByPath((hunks ?? []).filter((hunk) => hunk.status !== "deleted"));
  const stops = files.flatMap(([, list], fileIndex) => {
    const sorted = [...list].sort((a, b) => a.newStart - b.newStart);
    return sorted.map((hunk, hunkIndex) => ({
      fileIndex,
      fileCount: files.length,
      hunkIndex,
      hunkCount: sorted.length,
      hunk,
    }));
  });
  return new Walk(stops, (stop) => stop.fileIndex);
}

export function changedLines(hunk: Hunk): { readonly start: number; readonly length: number } {
  return { start: hunk.changeStart ?? hunk.newStart, length: hunk.changeLength ?? hunk.newLength };
}

export function sideOfCursor(hunk: Hunk, cursor: Cursor): number {
  const byPath = hunk.path.localeCompare(cursor.path);
  if (byPath !== 0) return byPath;
  const { start, length } = changedLines(hunk);
  if (start > cursor.line) return 1;
  return cursor.line < start + Math.max(1, length) ? 0 : -1;
}

export function changeBreadcrumb(stop: ChangeStop): string {
  return `${stop.hunk.path} · hunk ${stop.hunkIndex + 1}/${stop.hunkCount} · file ${stop.fileIndex + 1}/${stop.fileCount}`;
}

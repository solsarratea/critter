import type { Hunk } from "../../crit/hunkIndex";
import type { ReviewFile } from "../../crit/reviewFile";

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
  if (hunks === undefined) return [];
  const byPath = new Map<string, Hunk[]>();
  for (const hunk of hunks) byPath.set(hunk.path, [...(byPath.get(hunk.path) ?? []), hunk]);
  return [...byPath.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, list]) => ({
      path,
      status: list[0]?.status ?? "modified",
      hunks: list.length,
      openComments: review?.comments.filter((c) => !c.resolved && c.path === path).length ?? 0,
    }));
}

export function describeChange(file: ChangedFile): string {
  const parts: string[] = [file.status, `${file.hunks} hunk${file.hunks === 1 ? "" : "s"}`];
  if (file.openComments > 0) parts.push(`${file.openComments} open`);
  return parts.join(" · ");
}

import type { LineSpan } from "./threadModel";

export type AnchorLocation =
  | { readonly kind: "in-place" }
  | { readonly kind: "moved"; readonly lines: LineSpan }
  | { readonly kind: "missing" };

/** Where the commented text now sits. `expected` is 0-indexed, `anchor` is the text crit
 *  stored when the comment was placed. Exact match first, then whitespace-normalised;
 *  among several matches the one closest to `expected` wins. */
export function locateAnchor(
  documentLines: readonly string[],
  anchor: string | undefined,
  expected: LineSpan,
): AnchorLocation {
  if (anchor === undefined || anchor === "") return { kind: "in-place" };
  const wanted = anchor.split("\n");
  if (matchesAt(documentLines, wanted, expected.start, exact)) return { kind: "in-place" };
  const found =
    search(documentLines, wanted, expected.start, exact) ?? search(documentLines, wanted, expected.start, loose);
  if (found === undefined) return { kind: "missing" };
  return found === expected.start
    ? { kind: "in-place" }
    : { kind: "moved", lines: { start: found, end: found + wanted.length - 1 } };
}

type Compare = (a: string, b: string) => boolean;
const exact: Compare = (a, b) => a === b;
const loose: Compare = (a, b) => a.trim().replace(/\s+/g, " ") === b.trim().replace(/\s+/g, " ");

function matchesAt(lines: readonly string[], wanted: readonly string[], at: number, compare: Compare): boolean {
  if (at < 0 || at + wanted.length > lines.length) return false;
  return wanted.every((w, i) => compare(lines[at + i] ?? "", w));
}

function search(
  lines: readonly string[],
  wanted: readonly string[],
  near: number,
  compare: Compare,
): number | undefined {
  let best: number | undefined;
  for (let at = 0; at + wanted.length <= lines.length; at++) {
    if (!matchesAt(lines, wanted, at, compare)) continue;
    if (best === undefined || Math.abs(at - near) < Math.abs(best - near)) best = at;
  }
  return best;
}

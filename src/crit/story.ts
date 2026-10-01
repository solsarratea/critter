import { isRepoRelative, type ParseResult } from "./cli";

export interface HunkRef {
  readonly filePath: string;
  /** 0 for a file added on the branch. */
  readonly oldStart: number;
}

interface Prologue {
  readonly title: string;
  readonly overview: string;
  readonly motivation?: string;
  readonly keyChanges: readonly string[];
  readonly risks: readonly string[];
  readonly diagram?: string;
}

interface Chapter {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly hunkRefs: readonly HunkRef[];
  readonly diagram?: string;
}

interface SupportGroup {
  readonly hunkRefs: readonly HunkRef[];
  readonly reason: string;
}

interface Coverage {
  readonly ok: boolean;
  readonly indexed: number;
  readonly placed: number;
  readonly missing: readonly string[];
  readonly duplicated: readonly string[];
  readonly autoRepaired: boolean;
}

export interface Story {
  readonly version: number;
  readonly generatedAt?: string;
  readonly baseSha?: string;
  readonly headSha?: string;
  readonly scopeFingerprint?: string;
  readonly prologue: Prologue;
  readonly chapters: readonly Chapter[];
  readonly support: readonly SupportGroup[];
  readonly coverage?: Coverage;
}

export function parseStory(raw: unknown): ParseResult<Story> {
  if (!isRecord(raw)) return { ok: false, reason: "story: expected an object" };
  try {
    const prologueRaw = raw.prologue;
    if (!isRecord(prologueRaw)) throw new Error("story.prologue: expected an object");
    const prologue: Prologue = {
      title: optionalString(prologueRaw, "title") ?? "",
      overview: optionalString(prologueRaw, "overview") ?? "",
      keyChanges: stringArray(prologueRaw, "key_changes"),
      risks: stringArray(prologueRaw, "risks"),
      ...defined("motivation", nonEmpty(optionalString(prologueRaw, "motivation"))),
      ...defined("diagram", nonEmpty(optionalString(prologueRaw, "diagram"))),
    };
    const chapters = optionalArray(raw, "chapters").map((entry, index): Chapter => {
      if (!isRecord(entry)) throw new Error(`story.chapters[${index}]: expected an object`);
      return {
        id: optionalString(entry, "id") ?? `ch${index}`,
        title: optionalString(entry, "title") ?? "",
        summary: optionalString(entry, "summary") ?? "",
        hunkRefs: hunkRefs(entry, `story.chapters[${index}]`),
        ...defined("diagram", nonEmpty(optionalString(entry, "diagram"))),
      };
    });
    const support = optionalArray(raw, "support").map((entry, index): SupportGroup => {
      if (!isRecord(entry)) throw new Error(`story.support[${index}]: expected an object`);
      return { hunkRefs: hunkRefs(entry, `story.support[${index}]`), reason: optionalString(entry, "reason") ?? "" };
    });
    const story: Story = {
      version: optionalNumber(raw, "version") ?? 0,
      prologue,
      chapters,
      support,
      ...defined("generatedAt", nonEmpty(optionalString(raw, "generated_at"))),
      ...defined("baseSha", nonEmpty(optionalString(raw, "base_sha"))),
      ...defined("headSha", nonEmpty(optionalString(raw, "head_sha"))),
      ...defined("scopeFingerprint", nonEmpty(optionalString(raw, "scope_fingerprint"))),
      ...defined("coverage", coverage(raw.coverage)),
    };
    return { ok: true, value: story };
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export function storyHunkRefs(story: Story): readonly HunkRef[] {
  return [...story.chapters.flatMap((c) => c.hunkRefs), ...story.support.flatMap((s) => s.hunkRefs)];
}

function hunkRefs(record: Record<string, unknown>, where: string): readonly HunkRef[] {
  return optionalArray(record, "hunk_refs").map((ref, i) => {
    if (!isRecord(ref)) throw new Error(`${where}.hunk_refs[${i}]: expected an object`);
    const filePath = optionalString(ref, "file_path");
    const oldStart = optionalNumber(ref, "old_start");
    if (filePath === undefined || oldStart === undefined)
      throw new Error(`${where}.hunk_refs[${i}]: file_path and old_start required`);
    if (!isRepoRelative(filePath))
      throw new Error(`${where}.hunk_refs[${i}]: file_path must stay inside the repository`);
    return { filePath, oldStart };
  });
}

function coverage(value: unknown): Coverage | undefined {
  if (!isRecord(value)) return undefined;
  return {
    ok: value.ok === true,
    indexed: optionalNumber(value, "indexed") ?? 0,
    placed: optionalNumber(value, "placed") ?? 0,
    missing: stringArray(value, "missing"),
    duplicated: stringArray(value, "duplicated"),
    autoRepaired: value.auto_repaired === true,
  };
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === "" ? undefined : value;
}

function defined<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${key}: expected a string`);
  return value;
}

function optionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${key}: expected a number`);
  return value;
}

function optionalArray(record: Record<string, unknown>, key: string): readonly unknown[] {
  const value = record[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${key}: expected an array`);
  return value;
}

function stringArray(record: Record<string, unknown>, key: string): readonly string[] {
  return optionalArray(record, key).map((v, i) => {
    if (typeof v !== "string") throw new Error(`${key}[${i}]: expected a string`);
    return v;
  });
}

/** `git show <ref>:./<path>`; the `./` makes the path relative to the cwd, so a
 *  workspace folder inside a larger repo still resolves. */
export function showArgs(ref: string, relativePath: string): readonly string[] {
  return ["show", `${ref}:./${relativePath}`];
}

export function isSafeRef(ref: string): boolean {
  return ref !== "" && !ref.startsWith("-");
}

export interface BaseQuery {
  /** Folder the path is relative to (fsPath). */
  readonly folder: string;
  readonly ref: string;
}

export function encodeBaseQuery(query: BaseQuery): string {
  return JSON.stringify(query);
}

export function decodeBaseQuery(text: string): BaseQuery | undefined {
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== "object" || raw === null) return undefined;
    const { folder, ref } = raw as Record<string, unknown>;
    if (typeof folder !== "string" || typeof ref !== "string" || folder === "" || ref === "") return undefined;
    return { folder, ref };
  } catch {
    return undefined;
  }
}

/** True when `git show` says the path is absent at that ref (a file added on the branch). */
export function isMissingAtRef(stderr: string): boolean {
  return /exists on disk, but not in|does not exist in|fatal: path .* does not exist/i.test(stderr);
}

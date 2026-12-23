import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import type { Failed, ParseResult } from "./cli";

type WriteOutcome = { readonly kind: "ok" } | Failed;

const RENAME_ATTEMPTS = 5;

export async function rewriteReview(
  reviewFile: string,
  transform: (text: string) => ParseResult<string>,
): Promise<WriteOutcome> {
  let text: string;
  let mode: number;
  try {
    text = await fs.promises.readFile(reviewFile, "utf8");
    mode = (await fs.promises.stat(reviewFile)).mode & 0o777;
  } catch (error: unknown) {
    return { kind: "failed", message: `cannot read ${reviewFile}: ${describe(error)}` };
  }
  const next = transform(text);
  if (!next.ok) return { kind: "failed", message: next.reason };
  const temp = `${reviewFile}.tmp-${randomBytes(8).toString("hex")}`;
  let created = false;
  try {
    const handle = await fs.promises.open(temp, "wx", mode);
    created = true;
    try {
      await handle.writeFile(next.value, "utf8");
    } finally {
      await handle.close();
    }
    await renameWithRetry(temp, reviewFile, text);
  } catch (error: unknown) {
    if (created) await fs.promises.rm(temp, { force: true });
    return { kind: "failed", message: `cannot write ${reviewFile}: ${describe(error)}` };
  }
  return { kind: "ok" };
}

// Windows refuses to replace a file another process has open; a short retry covers it.
async function renameWithRetry(from: string, to: string, original: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    // An external writer can still race the gap between this read and rename.
    if ((await fs.promises.readFile(to, "utf8")) !== original)
      throw new Error("the review changed while editing; retry");
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (error: unknown) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (attempt >= RENAME_ATTEMPTS || (code !== "EPERM" && code !== "EBUSY")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

import * as fs from "node:fs";
import type { Failed, ParseResult } from "./cli";

type WriteOutcome = { readonly kind: "ok" } | Failed;

const RENAME_ATTEMPTS = 5;

export async function rewriteReview(
  reviewFile: string,
  transform: (text: string) => ParseResult<string>,
): Promise<WriteOutcome> {
  const before = await signature(reviewFile);
  let text: string;
  try {
    text = await fs.promises.readFile(reviewFile, "utf8");
  } catch (error: unknown) {
    return { kind: "failed", message: `cannot read ${reviewFile}: ${describe(error)}` };
  }
  const next = transform(text);
  if (!next.ok) return { kind: "failed", message: next.reason };
  const temp = `${reviewFile}.tmp-${process.pid}`;
  try {
    await fs.promises.writeFile(temp, next.value, "utf8");
    if ((await signature(reviewFile)) !== before) {
      await fs.promises.rm(temp, { force: true });
      return { kind: "failed", message: "the review changed while editing; retry" };
    }
    await renameWithRetry(temp, reviewFile);
  } catch (error: unknown) {
    await fs.promises.rm(temp, { force: true });
    return { kind: "failed", message: `cannot write ${reviewFile}: ${describe(error)}` };
  }
  return { kind: "ok" };
}

async function signature(file: string): Promise<string> {
  try {
    const s = await fs.promises.stat(file);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return "";
  }
}

// Windows refuses to replace a file another process has open; a short retry covers it.
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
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

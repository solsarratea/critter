// The rules of the editor test runner that need no editor: the launch guard, the time
// limit and the verdict that Mocha writes.

export const ALLOW_FLAG = "--allow-editor";
export const ALLOW_ENV = "ALLOW_EDITOR_TESTS";

/** The runner opens an editor window only on an explicit request. */
export function editorAllowed(argv: readonly string[], env: NodeJS.ProcessEnv): boolean {
  return argv.includes(ALLOW_FLAG) || env[ALLOW_ENV] === "1";
}

export function timeoutMs(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const ms = Number(value);
  if (!Number.isInteger(ms) || ms <= 0) {
    throw new Error(`CRIT_TEST_TIMEOUT_MS must be a positive whole number of milliseconds, got "${value}"`);
  }
  return ms;
}

export type Results = {
  readonly passes: number;
  readonly failures: number;
  readonly tests: number;
  readonly pending: number;
};

export type Verdict =
  | { readonly kind: "results"; readonly results: Results }
  | { readonly kind: "missing" }
  | { readonly kind: "malformed"; readonly reason: string };

const COUNTS = ["passes", "failures", "tests", "pending"] as const;

/** `text` is the content of the results file, undefined when the file is absent. */
export function readVerdict(text: string | undefined): Verdict {
  if (text === undefined) return { kind: "missing" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error: unknown) {
    return { kind: "malformed", reason: `not JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { kind: "malformed", reason: "not an object" };
  }
  const record = raw as Record<string, unknown>;
  for (const key of COUNTS) {
    const count = record[key];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      return { kind: "malformed", reason: `${key} is not a count: ${JSON.stringify(count)}` };
    }
  }
  const [passes, failures, tests, pending] = COUNTS.map((key) => record[key] as number) as [
    number,
    number,
    number,
    number,
  ];
  return { kind: "results", results: { passes, failures, tests, pending } };
}

/** The reason why `results` is not a pass, undefined for a pass. */
export function failureOf(results: Results, allowSkip: boolean): string | undefined {
  if (results.failures > 0) return `${results.failures} test(s) failed`;
  if (results.tests === 0) return "no test ran";
  if (results.pending > 0 && !allowSkip) {
    return `${results.pending} test(s) skipped: skipped tests are not a pass; install crit, or set CRIT_TEST_ALLOW_SKIP=1 to accept a partial run`;
  }
  return undefined;
}

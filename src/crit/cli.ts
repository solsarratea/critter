import { execFile } from "node:child_process";
import * as path from "node:path";

interface CritSession {
  readonly id: string;
  readonly args: readonly string[];
  readonly branch: string;
  readonly reviewFile: string;
  readonly pid: number;
  readonly port: number;
}

type CritDaemon = { readonly running: false } | { readonly running: true; readonly pid: number; readonly port: number };

/** `reviewFile` is null when several sessions match; `note` says so. */
export interface CritStatus {
  readonly vcs: string;
  readonly branch: string;
  readonly reviewFile: string | null;
  readonly reviewFileExists: boolean;
  readonly note?: string;
  readonly daemon: CritDaemon;
  readonly sessions: readonly CritSession[];
  readonly round?: number;
  readonly reviewType?: string;
  readonly origin?: string;
  readonly comments?: { readonly unresolved: number; readonly resolved: number };
}

export type ParseResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

export type Failed = { readonly kind: "failed"; readonly message: string };

export type CritFailure = { readonly kind: "missing-binary"; readonly critPath: string } | Failed;

export type StatusOutcome = { readonly kind: "ok"; readonly status: CritStatus } | CritFailure;

export function describeFailure(failure: CritFailure): string {
  return failure.kind === "failed" ? failure.message : `crit binary not found at ${failure.critPath}`;
}

export type RunOutcome = { readonly kind: "ok"; readonly stdout: string } | CritFailure;

export interface CommentSpec {
  readonly body: string;
  /** Repo-relative, forward slashes. Absent for a review-level comment. With `replyTo`
   *  it disambiguates the parent (`--path`). */
  readonly path?: string;
  /** 1-indexed. Absent with `path` means a file-level comment. */
  readonly startLine?: number;
  readonly endLine?: number;
  readonly author?: string;
  readonly session?: string;
  /** Parent comment id; makes this a reply. */
  readonly replyTo?: string;
  /** Resolve the parent after replying. Only with `replyTo`. */
  readonly resolve?: boolean;
}

export function commentArgs(spec: CommentSpec): readonly string[] {
  const args = ["comment"];
  if (spec.author !== undefined && spec.author !== "") args.push("--author", spec.author);
  if (spec.session !== undefined && spec.session !== "") args.push("--session", spec.session);
  if (spec.replyTo !== undefined) {
    args.push("--reply-to", spec.replyTo);
    if (spec.path !== undefined) args.push("--path", spec.path);
    if (spec.resolve === true) args.push("--resolve");
    args.push(spec.body);
    return args;
  }
  if (spec.path !== undefined) {
    if (spec.startLine === undefined) {
      args.push(spec.path);
    } else {
      const end = spec.endLine ?? spec.startLine;
      args.push(end === spec.startLine ? `${spec.path}:${spec.startLine}` : `${spec.path}:${spec.startLine}-${end}`);
    }
  }
  args.push(spec.body);
  return args;
}

/** Path of `file` relative to `folder` with forward slashes, or undefined when outside. */
export function relativePath(folder: string, file: string): string | undefined {
  const rel = path.relative(folder, file);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
  return rel.split(path.sep).join("/");
}

/** True for a relative path with no `..` segment, so it cannot leave the folder. */
export function isRepoRelative(file: string): boolean {
  if (file === "" || file.startsWith("/") || file.startsWith("\\") || /^[A-Za-z]:/.test(file)) return false;
  return !file.split(/[\\/]/).includes("..");
}

export interface ExecResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Must reject with `code: "ENOENT"` when the executable is missing. */
export type Exec = (
  file: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly timeoutMs: number; readonly signal?: AbortSignal },
) => Promise<ExecResult>;

export const nodeExec: Exec = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        cwd: options.cwd,
        timeout: options.timeoutMs,
        signal: options.signal,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error && !("code" in error && typeof error.code === "number")) {
          // spawn failures have no numeric exit code
          reject(error);
          return;
        }
        resolve({ code: error ? (error.code as number) : 0, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });

const DEFAULT_TIMEOUT_MS = 15_000;

export async function runCrit(options: {
  readonly critPath: string;
  readonly cwd: string;
  readonly args: readonly string[];
  readonly exec?: Exec;
  readonly signal?: AbortSignal;
}): Promise<RunOutcome> {
  const exec = options.exec ?? nodeExec;
  let result: ExecResult;
  try {
    result = await exec(options.critPath, options.args, {
      cwd: options.cwd,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error: unknown) {
    if (isErrnoException(error) && error.code === "ENOENT") {
      return { kind: "missing-binary", critPath: options.critPath };
    }
    return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
  }
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || "no output";
    return { kind: "failed", message: `crit ${options.args[0] ?? ""} exited with code ${result.code}: ${detail}` };
  }
  return { kind: "ok", stdout: result.stdout };
}

export async function runStatus(options: {
  readonly critPath: string;
  readonly cwd: string;
  readonly exec?: Exec;
  readonly signal?: AbortSignal;
}): Promise<StatusOutcome> {
  const run = await runCrit({ ...options, args: ["status", "--json"] });
  if (run.kind !== "ok") return run;
  const parsed = parseStatus(run.stdout);
  return parsed.ok ? { kind: "ok", status: parsed.value } : { kind: "failed", message: parsed.reason };
}

export interface HeldSession {
  readonly exited: boolean;
  stop(): void;
}

const DAEMON_READY_POLL_MS = 250;
const DAEMON_READY_TIMEOUT_MS = 5_000;

/** Holds a `crit --no-open` session so a later `crit story --story-file` finds a daemon
 *  that never opens a browser: crit ignores the ingest's own `--no-open` when it has to
 *  start the daemon itself. Stopping the session stops its daemon. Undefined when a
 *  daemon already runs here or none came up. */
export async function holdQuietSession(options: {
  readonly critPath: string;
  readonly cwd: string;
}): Promise<HeldSession | undefined> {
  const daemonRunning = async (): Promise<boolean> => {
    const status = await runStatus(options);
    return status.kind === "ok" && status.status.daemon.running;
  };
  if (await daemonRunning()) return undefined;
  let exited = false;
  const child = execFile(options.critPath, ["--no-open", "--quiet"], { cwd: options.cwd, windowsHide: true }, () => {
    exited = true;
  });
  const held: HeldSession = {
    get exited() {
      return exited;
    },
    stop: () => {
      child.kill();
    },
  };
  const deadline = Date.now() + DAEMON_READY_TIMEOUT_MS;
  while (!exited && Date.now() < deadline) {
    if (await daemonRunning()) return held;
    await new Promise((resolve) => setTimeout(resolve, DAEMON_READY_POLL_MS));
  }
  held.stop();
  return undefined;
}

export function parseStatus(text: string): ParseResult<CritStatus> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error: unknown) {
    return {
      ok: false,
      reason: `crit status output is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!isRecord(raw)) {
    return { ok: false, reason: "crit status output is not an object" };
  }
  try {
    const status: CritStatus = {
      vcs: requireString(raw, "vcs"),
      branch: requireString(raw, "branch"),
      reviewFile:
        raw["review_file"] === null || raw["review_file"] === undefined ? null : requireString(raw, "review_file"),
      reviewFileExists: requireBoolean(raw, "review_file_exists"),
      daemon: parseDaemon(raw["daemon"]),
      sessions: parseSessions(raw["sessions"]),
      ...optionalString(raw, "note"),
      ...optionalNumber(raw, "round"),
      ...optionalString(raw, "review_type", "reviewType"),
      ...optionalString(raw, "origin"),
      ...parseComments(raw["comments"]),
    };
    return { ok: true, value: status };
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function parseDaemon(value: unknown): CritDaemon {
  if (!isRecord(value)) throw new Error("daemon: expected an object");
  if (requireBoolean(value, "running")) {
    return { running: true, pid: requireNumber(value, "pid"), port: requireNumber(value, "port") };
  }
  return { running: false };
}

function parseSessions(value: unknown): readonly CritSession[] {
  if (!Array.isArray(value)) throw new Error("sessions: expected an array");
  return value.map((entry: unknown, index) => {
    if (!isRecord(entry)) throw new Error(`sessions[${index}]: expected an object`);
    const args = entry["args"];
    if (args !== null && args !== undefined && !(Array.isArray(args) && args.every((a) => typeof a === "string"))) {
      throw new Error(`sessions[${index}].args: expected an array of strings or null`);
    }
    return {
      id: requireString(entry, "id"),
      args: Array.isArray(args) ? (args as string[]) : [],
      branch: requireString(entry, "branch"),
      reviewFile: requireString(entry, "review_file"),
      pid: requireNumber(entry, "pid"),
      port: requireNumber(entry, "port"),
    };
  });
}

function parseComments(value: unknown): Pick<CritStatus, "comments"> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error("comments: expected an object");
  return { comments: { unresolved: requireNumber(value, "unresolved"), resolved: requireNumber(value, "resolved") } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") throw new Error(`${key}: expected a string`);
  return value;
}

function requireNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${key}: expected a number`);
  return value;
}

function requireBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") throw new Error(`${key}: expected a boolean`);
  return value;
}

function optionalString(record: Record<string, unknown>, key: string, as: string = key): Record<string, string> {
  const value = record[key];
  if (value === undefined) return {};
  if (typeof value !== "string") throw new Error(`${key}: expected a string`);
  return { [as]: value };
}

function optionalNumber(record: Record<string, unknown>, key: string): Record<string, number> {
  const value = record[key];
  if (value === undefined) return {};
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${key}: expected a number`);
  return { [key]: value };
}

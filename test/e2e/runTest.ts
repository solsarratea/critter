// Launches the extension-host integration suite inside VSCodium (not the
// @vscode/test-electron default VS Code download). The editor is found through the
// `codium` command on PATH; CRIT_TEST_EDITOR=/path/to/executable overrides that.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { critOnPath, projectRoot } from "../helpers/main";
import {
  ALLOW_ENV,
  ALLOW_FLAG,
  editorAllowed,
  failureOf,
  type Results,
  readVerdict,
  timeoutMs,
  type Verdict,
} from "./runnerRules";

/** Locates the VSCodium executable without any machine-specific path:
 *  1. CRIT_TEST_EDITOR, when set, is used as-is.
 *  2. Otherwise the `codium` command on PATH is resolved through its symlinks and the
 *     editor executable is derived from where that CLI script lives.
 *  Anything else is a blocked test, not a pass. */
function resolveEditor(): string {
  const override = process.env["CRIT_TEST_EDITOR"];
  if (override !== undefined && override !== "") {
    if (!fs.existsSync(override)) throw blocked(`CRIT_TEST_EDITOR points to "${override}", which does not exist.`);
    return override;
  }
  const cli = findOnPath(process.platform === "win32" ? "codium.cmd" : "codium");
  if (cli === undefined) throw blocked("no `codium` command on PATH and CRIT_TEST_EDITOR is not set.");
  const candidate = executableFromCli(fs.realpathSync(cli));
  if (candidate === undefined || !fs.existsSync(candidate)) {
    throw blocked(`could not derive the editor executable from the codium CLI at "${cli}"; set CRIT_TEST_EDITOR.`);
  }
  return candidate;
}

function findOnPath(command: string): string | undefined {
  for (const dir of (process.env["PATH"] ?? "").split(path.delimiter)) {
    if (dir === "") continue;
    const file = path.join(dir, command);
    if (fs.existsSync(file)) return file;
  }
  return undefined;
}

/** The `codium` CLI ships inside the installation: <App>.app/Contents/Resources/app/bin/codium
 *  on macOS, <install>/bin/codium next to the <install>/codium binary on Linux and Windows. */
function executableFromCli(cliRealPath: string): string | undefined {
  if (process.platform === "darwin") {
    let dir = path.dirname(cliRealPath);
    while (!dir.endsWith(".app")) {
      const parent = path.dirname(dir);
      if (parent === dir) return undefined;
      dir = parent;
    }
    const macos = path.join(dir, "Contents", "MacOS");
    const [binary] = fs.existsSync(macos) ? fs.readdirSync(macos) : [];
    return binary === undefined ? undefined : path.join(macos, binary);
  }
  const install = path.dirname(path.dirname(cliRealPath));
  return path.join(install, process.platform === "win32" ? "VSCodium.exe" : "codium");
}

function verdictIn(file: string): Verdict {
  return readVerdict(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
}

function blocked(reason: string): Error {
  return new Error(`VSCodium not found: ${reason} This is a blocked test, not a pass.`);
}

type Attempt = { readonly verdict: Verdict; readonly cleanExit: boolean };

// What a signal must end: the editor of the current attempt and its scratch folder.
let cleanup: (() => void) | undefined;

/** The editor is spawned here, not through @vscode/test-electron, so the child is ours: the
 *  arguments are the ones that package passes, and the watchdog closes it by PID. */
function launchEditor(
  editor: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): { readonly child: ChildProcess; readonly exited: Promise<number | null> } {
  const child = spawn(editor, [...args], {
    env,
    stdio: ["ignore", "inherit", "inherit"],
    detached: process.platform !== "win32", // its own process group, so closeEditor reaches the renderers too
  });
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code));
  });
  return { child, exited };
}

/** Ends the editor and every process it spawned. */
function closeEditor(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    // already gone
  }
}

async function attempt(
  editor: string,
  extensionDevelopmentPath: string,
  extensionTestsPath: string,
  limitMs: number,
): Promise<Attempt> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "critter-e2e-"));
  const keep = process.env["CRIT_TEST_KEEP"] === "1";
  let stop: (() => void) | undefined;
  cleanup = () => {
    stop?.();
    if (!keep) fs.rmSync(scratch, { recursive: true, force: true });
  };
  try {
    const workspace = path.join(scratch, "workspace");
    fs.mkdirSync(workspace);
    execFileSync("git", ["init", "-q"], { cwd: workspace });
    const resultsFile = path.join(scratch, "results.json");
    const { child, exited } = launchEditor(
      editor,
      [
        workspace,
        "--user-data-dir",
        path.join(scratch, "user-data"),
        "--extensions-dir",
        path.join(scratch, "extensions"),
        "--disable-extensions",
        "--disable-workspace-trust",
        ...(keep ? ["--log=trace"] : []),
        "--no-sandbox",
        "--disable-gpu-sandbox",
        "--disable-updates",
        "--skip-welcome",
        "--skip-release-notes",
        "--no-cached-data",
        `--extensionTestsPath=${extensionTestsPath}`,
        `--extensionDevelopmentPath=${extensionDevelopmentPath}`,
      ],
      { ...process.env, CRIT_TEST_WORKSPACE: workspace, CRIT_TEST_RESULTS: resultsFile },
    );
    stop = () => closeEditor(child);
    const watchdog = closeEditorAfterResults(resultsFile, limitMs, stop);
    let code: number | null;
    try {
      code = await exited;
    } catch (error: unknown) {
      console.error(`e2e: the editor did not start: ${error instanceof Error ? error.message : String(error)}`);
      code = null;
    } finally {
      watchdog.dispose();
    }
    return { verdict: verdictIn(resultsFile), cleanExit: code === 0 };
  } finally {
    if (keep) console.error(`keeping scratch profile at ${scratch}`);
    cleanup();
    cleanup = undefined;
  }
}

// The editor sometimes hangs on shutdown after the host exited ("onWillShutdown is taking a
// long time"), and never exits. Once Mocha has written its verdict, wait a grace period and
// close the editor ourselves; the results file is what we trust anyway. The same hang can
// follow a host that exited before Mocha ran, with no verdict at all: a hard limit covers it.
function closeEditorAfterResults(resultsFile: string, limitMs: number, close: () => void): { dispose(): void } {
  const graceMs = 15_000;
  const startedAt = Date.now();
  let closeAt: number | undefined;
  const timer = setInterval(() => {
    if (closeAt === undefined && fs.existsSync(resultsFile)) closeAt = Date.now() + graceMs;
    const hung = closeAt !== undefined && Date.now() >= closeAt;
    const overLimit = Date.now() - startedAt >= limitMs;
    if (!hung && !overLimit) return;
    clearInterval(timer);
    console.error(
      hung
        ? "e2e: the editor did not close after the tests finished; closing it"
        : `e2e: no verdict after ${limitMs}ms; closing the editor`,
    );
    close();
  }, 1000);
  return { dispose: () => clearInterval(timer) };
}

function report(results: Results): void {
  console.log(`results file: ${results.passes} passing, ${results.failures} failing, ${results.pending} pending`);
}

async function main(): Promise<void> {
  if (!editorAllowed(process.argv.slice(2), process.env)) {
    throw new Error(
      `This runner opens a VSCodium window. Run "pnpm run test:e2e", or pass ${ALLOW_FLAG}, or set ${ALLOW_ENV}=1.`,
    );
  }
  const limitMs = timeoutMs(process.env["CRIT_TEST_TIMEOUT_MS"], 600_000);
  if (!critOnPath() && process.env["CRIT_TEST_ALLOW_SKIP"] !== "1") {
    throw new Error(
      "crit is not on PATH, so most suites would skip. Install crit (https://github.com/tomasz-tomczyk/crit#quickstart), or set CRIT_TEST_ALLOW_SKIP=1 to run only the suites that do not need it.",
    );
  }
  const editor = resolveEditor();
  const extensionDevelopmentPath = projectRoot();
  const extensionTestsPath = path.join(__dirname, "suite", "index");
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      console.error(`e2e: ${signal} received; closing the editor`);
      cleanup?.();
      process.exit(1);
    });
  }
  for (let run = 1; run <= 2; run++) {
    const { verdict, cleanExit } = await attempt(editor, extensionDevelopmentPath, extensionTestsPath, limitMs);
    if (verdict.kind === "malformed") throw new Error(`e2e: the results file is malformed: ${verdict.reason}`);
    if (verdict.kind === "missing") {
      if (cleanExit) throw new Error("e2e: the editor exited with code 0 but wrote no verdict, so no test ran");
      // The editor terminated the host before Mocha finished: no verdict, not a failure.
      console.error(
        `e2e run ${run}: the editor ended the run before the tests finished${run < 2 ? "; retrying once" : ""}`,
      );
      continue;
    }
    report(verdict.results);
    const failure = failureOf(verdict.results, process.env["CRIT_TEST_ALLOW_SKIP"] === "1");
    if (failure !== undefined) throw new Error(failure);
    if (verdict.results.pending > 0) {
      console.error(`e2e: ${verdict.results.pending} test(s) skipped; suites skip when crit is not on PATH`);
    }
    return;
  }
  throw new Error("e2e: no test verdict after two runs; see the kept profile logs (CRIT_TEST_KEEP=1)");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

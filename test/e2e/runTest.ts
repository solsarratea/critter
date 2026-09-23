// Launches the extension-host integration suite inside VSCodium (not the
// @vscode/test-electron default VS Code download). The editor is found through the
// `codium` command on PATH; CRIT_TEST_EDITOR=/path/to/executable overrides that.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";
import { projectRoot } from "../helpers/main";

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

function readResults(file: string, cleanExit: boolean): Results | undefined {
  try {
    if (cleanExit && !fs.existsSync(file)) return { passes: 0, failures: 0, tests: 0, pending: 0 };
    const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof raw !== "object" || raw === null) return undefined;
    const r = raw as Record<string, unknown>;
    const n = (key: string): number => (typeof r[key] === "number" ? (r[key] as number) : 0);
    return { passes: n("passes"), failures: n("failures"), tests: n("tests"), pending: n("pending") };
  } catch {
    return undefined;
  }
}

function blocked(reason: string): Error {
  return new Error(`VSCodium not found: ${reason} This is a blocked test, not a pass.`);
}

type Results = { passes: number; failures: number; tests: number; pending: number };

async function attempt(
  editor: string,
  extensionDevelopmentPath: string,
  extensionTestsPath: string,
): Promise<Results | undefined> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "crit-review-e2e-"));
  const workspace = path.join(scratch, "workspace");
  fs.mkdirSync(workspace);
  execFileSync("git", ["init", "-q"], { cwd: workspace });
  const resultsFile = path.join(scratch, "results.json");
  let launchError: unknown;
  const watchdog = closeEditorAfterResults(resultsFile, scratch);
  try {
    await runTests({
      vscodeExecutablePath: editor,
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
        workspace,
        "--user-data-dir",
        path.join(scratch, "user-data"),
        "--extensions-dir",
        path.join(scratch, "extensions"),
        "--disable-extensions",
        "--disable-workspace-trust",
        ...(process.env["CRIT_TEST_KEEP"] === "1" ? ["--log=trace"] : []),
      ],
      extensionTestsEnv: { CRIT_TEST_WORKSPACE: workspace, CRIT_TEST_RESULTS: resultsFile },
    });
  } catch (error: unknown) {
    launchError = error;
  } finally {
    watchdog.dispose();
  }
  const results = readResults(resultsFile, launchError === undefined);
  if (process.env["CRIT_TEST_KEEP"] === "1") {
    console.error(`keeping scratch profile at ${scratch}`);
  } else {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return results;
}

// The editor sometimes hangs on shutdown after the host exited ("onWillShutdown is taking a
// long time"), and runTests never returns. Once Mocha has written its verdict, wait a
// grace period and close the editor ourselves; the results file is what we trust anyway.
function closeEditorAfterResults(resultsFile: string, scratch: string): { dispose(): void } {
  const graceMs = 15_000;
  let closeAt: number | undefined;
  const timer = setInterval(() => {
    if (closeAt === undefined) {
      if (fs.existsSync(resultsFile)) closeAt = Date.now() + graceMs;
      return;
    }
    if (Date.now() < closeAt) return;
    clearInterval(timer);
    console.error("e2e: the editor did not close after the tests finished; closing it");
    try {
      if (process.platform === "win32") execFileSync("taskkill", ["/F", "/FI", `COMMANDLINE eq *${scratch}*`]);
      else execFileSync("pkill", ["-f", scratch]);
    } catch {
      // nothing left to close
    }
  }, 1000);
  return { dispose: () => clearInterval(timer) };
}

async function main(): Promise<void> {
  const editor = resolveEditor();
  const extensionDevelopmentPath = projectRoot();
  const extensionTestsPath = path.join(__dirname, "suite", "index");
  for (let run = 1; run <= 2; run++) {
    const results = await attempt(editor, extensionDevelopmentPath, extensionTestsPath);
    if (results === undefined) {
      // The editor terminated the host before Mocha finished: no verdict, not a failure.
      console.error(
        `e2e run ${run}: the editor ended the run before the tests finished${run < 2 ? "; retrying once" : ""}`,
      );
      continue;
    }
    console.log(`results file: ${results.passes} passing, ${results.failures} failing, ${results.pending} pending`);
    if (results.failures > 0 || results.tests === 0) throw new Error(`${results.failures} test(s) failed`);
    return;
  }
  throw new Error("e2e: no test verdict after two runs; see the kept profile logs (CRIT_TEST_KEEP=1)");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

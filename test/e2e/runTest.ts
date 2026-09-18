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

function blocked(reason: string): Error {
  return new Error(`VSCodium not found: ${reason} This is a blocked test, not a pass.`);
}

async function main(): Promise<void> {
  const extensionDevelopmentPath = projectRoot();
  const extensionTestsPath = path.join(__dirname, "suite", "index");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "crit-review-e2e-"));
  const workspace = path.join(scratch, "workspace");
  fs.mkdirSync(workspace);
  // The extension activates on workspaceContains:.git, so the workspace must be a repo.
  execFileSync("git", ["init", "-q"], { cwd: workspace });

  try {
    await runTests({
      vscodeExecutablePath: resolveEditor(),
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
      ],
      extensionTestsEnv: { CRIT_TEST_WORKSPACE: workspace },
    });
  } finally {
    if (process.env["CRIT_TEST_KEEP"] === "1") {
      console.error(`keeping scratch profile at ${scratch}`);
    } else {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

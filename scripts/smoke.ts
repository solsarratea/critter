// Packages the VSIX, checks its contents and installs it into a throwaway VSCodium profile.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { projectRoot } from "../test/helpers/main";
import { checkVsixContents, readManifest, vsixPath } from "./vsix";

const root = projectRoot();

function run(cmd: string, args: readonly string[]): string {
  return execFileSync(cmd, [...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function main(): void {
  const pkg = readManifest(root);
  const vsix = vsixPath(root, pkg);
  const cli = process.env["CRIT_TEST_CLI"] ?? "codium";

  run("pnpm", ["run", "package"]);
  console.log(checkVsixContents(vsix));

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "critter-smoke-"));
  const profile = [
    "--user-data-dir",
    path.join(scratch, "user-data"),
    "--extensions-dir",
    path.join(scratch, "extensions"),
  ];
  try {
    const version = run(cli, ["--version"]).trim().split("\n")[0] ?? "unknown";
    run(cli, [...profile, "--install-extension", vsix]);
    const installed = run(cli, [...profile, "--list-extensions", "--show-versions"]).trim();
    const expected = `${pkg.publisher}.${pkg.name}@${pkg.version}`;
    if (!installed.split("\n").includes(expected)) {
      throw new Error(`expected ${expected} in installed list, got:\n${installed}`);
    }
    console.log(`installed ok: ${expected} in ${cli} ${version} (throwaway profile)`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

main();

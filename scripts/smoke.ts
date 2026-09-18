// Packaged smoke check: build the VSIX, inspect its contents, install it into a
// throwaway VSCodium profile and confirm the editor lists it. Never touches the
// user's real profile. Compiled by `tsc -p .` to out/scripts/smoke.js.
// Set CRIT_TEST_CLI to override the `codium` CLI path.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { projectRoot } from "../test/helpers/main";

const root = projectRoot();

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly publisher: string;
}

function readManifest(): Manifest {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  if (typeof raw !== "object" || raw === null) throw new Error("package.json is not an object");
  const record = raw as Record<string, unknown>;
  for (const key of ["name", "version", "publisher"]) {
    if (typeof record[key] !== "string") throw new Error(`package.json ${key} must be a string`);
  }
  return {
    name: record["name"] as string,
    version: record["version"] as string,
    publisher: record["publisher"] as string,
  };
}

function run(cmd: string, args: readonly string[]): string {
  return execFileSync(cmd, [...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function main(): void {
  const pkg = readManifest();
  const vsix = path.join(root, "build", `${pkg.name}-${pkg.version}.vsix`);
  const cli = process.env["CRIT_TEST_CLI"] ?? "codium";

  run("npm", ["run", "package"]);
  if (!fs.existsSync(vsix)) throw new Error(`VSIX not produced at ${vsix}`);

  const listing = run("unzip", ["-Z1", vsix]).trim().split("\n").sort();
  // Exact allowlist: anything else in the archive is a packaging leak.
  const expected = [
    "[Content_Types].xml",
    "extension.vsixmanifest",
    "extension/LICENSE.txt",
    "extension/changelog.md",
    "extension/dist/extension.js",
    "extension/package.json",
    "extension/readme.md",
  ].sort();
  const missing = expected.filter((file) => !listing.includes(file));
  const extra = listing.filter((file) => !expected.includes(file));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `VSIX contents differ from the allowlist. missing: [${missing.join(", ")}] extra: [${extra.join(", ")}]`,
    );
  }
  console.log(`vsix ok: ${listing.length} entries, ${(fs.statSync(vsix).size / 1024).toFixed(1)} KiB`);

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "crit-review-smoke-"));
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

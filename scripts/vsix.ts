// The static checks on a packaged VSIX, used by the smoke test.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly publisher: string;
}

export function readManifest(root: string): Manifest {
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

export function vsixPath(root: string, pkg: Manifest): string {
  return path.join(root, "build", `${pkg.name}-${pkg.version}.vsix`);
}

/** Every file a VSIX may hold. A new file in the package must come here on purpose. */
const ALLOWLIST: readonly string[] = [
  "[Content_Types].xml",
  "extension.vsixmanifest",
  "extension/LICENSE.txt",
  "extension/dist/extension.js",
  "extension/media/critter.png",
  "extension/media/speech-bubble.svg",
  "extension/package.json",
  "extension/readme.md",
];

export function compareWithAllowlist(listing: readonly string[]): {
  readonly missing: readonly string[];
  readonly extra: readonly string[];
} {
  return {
    missing: ALLOWLIST.filter((file) => !listing.includes(file)).sort(),
    extra: listing.filter((file) => !ALLOWLIST.includes(file)).sort(),
  };
}

/** Throws when the entries of `vsix` differ from the allowlist. Returns a summary line. */
export function checkVsixContents(vsix: string): string {
  if (!fs.existsSync(vsix)) throw new Error(`no VSIX at ${vsix}`);
  const listing = execFileSync("unzip", ["-Z1", vsix], { encoding: "utf8" }).trim().split("\n");
  const { missing, extra } = compareWithAllowlist(listing);
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `VSIX contents differ from the allowlist. missing: [${missing.join(", ")}] extra: [${extra.join(", ")}]`,
    );
  }
  return `vsix ok: ${listing.length} entries, ${(fs.statSync(vsix).size / 1024).toFixed(1)} KiB`;
}

// Checks the contents of a VSIX against the allowlist. No editor starts.
// With a path, it checks that file. With no path, it packages the VSIX first.
import { execFileSync } from "node:child_process";
import { projectRoot } from "../test/helpers/main";
import { checkVsixContents, readManifest, vsixPath } from "./vsix";

function main(): void {
  const root = projectRoot();
  const given = process.argv[2];
  if (given === undefined) {
    execFileSync("pnpm", ["run", "package"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  }
  console.log(checkVsixContents(given ?? vsixPath(root, readManifest(root))));
}

try {
  main();
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

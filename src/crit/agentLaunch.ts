import * as path from "node:path";

/** Accept only a bare program name from the retired user setting. Never parse a command line. */
export function agentExecutable(executable: string, legacy = ""): string | undefined {
  const name = executable.trim();
  if (name) return name;
  const old = legacy.trim() || "claude";
  return /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(old) ? old : undefined;
}

/** The full path of a program: a path as it is, a bare name through PATH. Relative PATH entries are
 *  skipped: they can point into the repository, which could then supply its own "claude". */
export function findExecutable(
  name: string,
  env: { readonly PATH?: string | undefined; readonly PATHEXT?: string | undefined },
  cwd: string,
  isFile: (file: string) => boolean,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const pathOf = platform === "win32" ? path.win32 : path.posix;
  const extensions =
    platform === "win32" ? ["", ...(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  const withExtension = (file: string): string | undefined =>
    extensions.map((extension) => file + extension).find((candidate) => isFile(candidate));
  if (pathOf.isAbsolute(name) || /[\\/]/.test(name)) return withExtension(pathOf.resolve(cwd, name));
  for (const dir of (env.PATH ?? "").split(pathOf.delimiter)) {
    const found = pathOf.isAbsolute(dir) ? withExtension(pathOf.join(dir, name)) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

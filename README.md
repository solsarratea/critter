# Crit Review

[crit](https://github.com/tomasz-tomczyk/crit) review comments and stories inside
VSCodium.

Status: step 11 of `docs/PLAN.md`. In a trusted git workspace the extension finds the
branch's crit review and shows every line comment as a native comment thread in the
editor gutter, replies included, resolved threads collapsed, and keeps them in sync as
crit or an agent changes the review file. To add a comment, hover a line or select a
range, click the "+" in the gutter, type, and press **Add Comment**: the extension runs
`crit comment` for you, authored with your git identity, and the thread appears with
crit's own id. Inside a thread, **Reply** and **Reply & Resolve** write through crit as
well; a resolved thread collapses. A status bar item reads `Crit · round N · M open` and
follows the review live; clicking it opens a menu with refresh, status, dump and the
output channel. The editor's gutter also shows the whole branch diff against the review's base commit,
detected from git until a review exists (green added, blue changed, red deleted, click to peek), and
**Crit: Open Diff Against Review Base** opens the side-by-side diff editor. To have an agent act on the comments, pick **Address comments with agent** from the
status bar menu, or press **Ask Agent** in a thread's header for one comment: the
extension runs `crit.agentCommand` (default `claude -p`) in a "crit agent" terminal
with a prompt listing the comments and crit's rules for agents; the replies appear in
the threads as the agent writes them. A "Crit" view in the activity bar lists every comment of the review, review-level ones
first, then per file, with file-level comments that have no line; clicking a comment
opens the file at its lines. When a file changes under a comment, the thread follows
its text and is labelled "moved", or "drifted" if the text is gone. Commands: **Crit: Load Comments** refreshes the threads by
hand. **Crit: Show Status** runs `crit status --json` for the
current workspace folder and prints branch, review file, round, comment counts and
daemon state to the "Crit" output channel. **Crit: Dump Review** reads the branch's
review file and lists every comment in the same text form as `crit comments --all`. If the binary is missing you get one warning with links to
install it or set `crit.path`. In a Restricted Mode workspace it asks you to trust the
folder before running crit.

## Requirements

- VSCodium 1.90 or newer
- The `crit` binary on PATH, or its location in the `crit.path` setting

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `crit.path` | `crit` | Path to the crit executable. Workspace-level values are ignored in untrusted workspaces. |
| `crit.baseBranch` | `""` | Branch the diff is measured against before a review exists. Empty detects `origin/HEAD`, `main`, `master`. |
| `crit.agentCommand` | `claude -p` | Agent CLI run in the terminal with the prompt as its last argument. |
| `crit.agentName` | `Claude Code` | Author name the agent is told to use for its replies. |


## Develop

```sh
npm install
npm run build        # esbuild CLI: bundle src/ to dist/extension.js (CommonJS, vscode external)
npm run typecheck
npm run knip         # unused files, exports and dependencies across the project
npm run lint         # biome check (format + lint rules), then npm run knip
npm run lint:fix     # apply biome's safe fixes and formatting, then knip
npm run format       # formatting only
npm run check        # typecheck + lint
npm run package      # build/crit-review-<version>.vsix
```

Formatting and lint conventions live in `biome.json`: two-space indent, 120 columns,
double quotes, trailing commas, semicolons, organised imports, no unused variables or
imports, `const` by default, no non-null assertions.

Press F5 in VSCodium to launch an Extension Development Host with the extension loaded
from source. Then open a git repository in that window and run `Crit: Show Status`.

### Editor files in `.vscode/`

Both are read by the editor, not by the build.

- `launch.json` defines what F5 does: start an Extension Development Host with this
  folder as the extension, map breakpoints in `src/` to `dist/` through source maps,
  and run the build task first.
- `tasks.json` defines that build task, `npm run build`, with the esbuild problem
  matcher so build errors appear in the Problems panel. Without it F5 would launch
  stale code.

## Test

All tests target VSCodium. The extension-host suite finds the editor through the
`codium` command on PATH (enable it from VSCodium's command palette with "Shell
Command: Install 'codium' command in PATH"). Set `CRIT_TEST_EDITOR` to the editor
executable to override that.

```sh
npm run test:unit    # parser and CLI wrapper, no editor needed
npm run test:e2e     # extension-host tests inside VSCodium, throwaway profile
                     # Mocha writes results.json plus a hook/test trace into the
                     # profile; the runner trusts that file over the exit code and
                     # retries once if the editor ends the run before Mocha finishes.
                     # CRIT_TEST_KEEP=1 keeps the profile (with --log=trace) so its
                     # logs can be read. Wrap in `timeout 480` on CI.
npm run test:smoke   # scripts/smoke.ts: package the VSIX, install into a throwaway VSCodium profile
npm test             # all three
```

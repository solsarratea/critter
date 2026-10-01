# Crit For VSCodium

Based on [crit](https://github.com/tomasz-tomczyk/crit). Review agent's changes inside 
VSCodium.

## What it does

### Start from diff and changes:

- **Crit: Open Diff Against Review Base** opens the side-by-side diff of the file you
  are in against the review base. The whole branch diff is also painted in the gutter.
- A "Changes" view lists every file the branch changed against that base, with its hunk
  and open-comment counts; clicking a file opens its diff.
- The list follows git: a commit, checkout or reset refreshes it without a command. On
  the default branch the base is HEAD, so committed files leave the list; on a feature
  branch the base is the merge base, so the list keeps the whole branch diff.

### Comments

- Add a comment from the gutter ("+", then **Add Comment**); answer with **Reply** or
  **Reply & Resolve**.
- A "Crit" view lists every comment, review-level and file-level ones included;
  clicking one opens the file at its lines.

### Agent

There are two ways to get comments to the agent:

**1. Session loop: through crit sesion**

1. Start a session: **Start review** in the status bar menu runs `crit --no-open` in a
   "crit" terminal, or the agent runs `crit --no-open` itself and waits.
2. Comment in the gutter.
3. Run **Finish review** from the status bar menu. crit computes approval and hands the
   open comments, with the command for the next round, to whoever is waiting on `crit`;
   the status bar says "waiting for agent" until the next round lands.
4. The agent makes the changes, replies, and runs the next-round command. Repeat until
   you finish with nothing open, which crit counts as approved.

**2. Direct hand-off (no crit session)**

1. Comment in the gutter.
2. Run **Address comments with agent** (every open comment) or **Ask Agent** on one
   thread. The prompt goes to the "crit agent" terminal.
3. The agent makes the changes and replies through `crit comment`; the replies appear
   in the threads.
4. Resolve the threads yourself, and hand off again if more is needed.


### Story mode

- A "Story" view shows the crit story: prologue, chapters and hunks, with read marks
  per chapter. `Ctrl+Alt+]` / `Ctrl+Alt+[` walk the hunks in reading order.
- **Crit: Open Story** opens a markdown preview with a link from every hunk to its
line.
- With no story yet, Open Story offers to have the agent write one from the current
  diff. The story opens in the editor when it lands; crit's browser UI is not opened.
  The files handed to the agent live in `.crit/agent/` inside the repo, git-ignored and
  safe to delete.

### Status and diagnostics

- A status bar item shows the round, the open count and the story position; click it
  for the menu.
- **Crit: Show Status** and **Crit: Dump Review** print diagnostics to the Crit output
  channel.
- Restricted Mode folders are never touched until trusted.

## Additional: Commit from the editor
Use VSCodium's built-in Git support.

1. Open Source Control: `Ctrl+Shift+G` (the Control key on macOS too, not Cmd), the
   branch icon in the activity bar, or **View: Show Source Control** from the command
   palette (`Cmd+Shift+P`).
2. Type the message in the Git box. The "Crit" entry in the same view has no input box;
   it only feeds the gutter diff.
3. Press `Cmd+Enter` (`Ctrl+Enter` on Linux and Windows). With nothing staged, VSCodium
   offers to stage everything and commit.

**Git: Commit** from the command palette does the same without opening the view. The
Changes view updates by itself once the commit lands.

## Requirements

- VSCodium 1.90 or newer
- The `crit` binary on PATH, or its location in the `crit.path` setting

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `crit.path` | `crit` | Path to the crit executable. Workspace-level values are ignored in untrusted workspaces. |
| `crit.baseBranch` | `""` | Branch the diff is measured against before a review exists. Empty detects `origin/HEAD`, `main`, `master`. |
| `crit.agentCommand` | `claude` | Interactive agent CLI started in the terminal with the prompt as its last argument; later hand-offs are pasted into the running session. |
| `crit.agentName` | `Claude Code` | Author name the agent is told to use for its replies. |


## Develop

```sh
pnpm install
pnpm run build        # esbuild CLI: bundle src/ to dist/extension.js (CommonJS, vscode external)
pnpm run typecheck
pnpm run knip         # unused files, exports and dependencies across the project
pnpm run lint         # biome check (format + lint rules), then pnpm run knip
pnpm run lint:fix     # apply biome's safe fixes and formatting, then knip
pnpm run format       # formatting only
pnpm run check        # typecheck + lint
pnpm run package      # build/crit-review-<version>.vsix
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
- `tasks.json` defines that build task, `pnpm run build`, with the esbuild problem
  matcher so build errors appear in the Problems panel. Without it F5 would launch
  stale code.

## Install a checkpoint

For testing it locally:

```sh
pnpm run package                                        # typecheck, bundle, write build/crit-review-<version>.vsix
codium --install-extension build/crit-review-0.1.0.vsix
```


## Test

The test suite covers the editor-independent code in `src/crit/` and the pure view
models in `src/editor/`; nothing in it opens an editor window.

```sh
pnpm run test:unit    # parsers, CLI argv, review edits, daemon calls, view models
pnpm run test:smoke   # scripts/smoke.ts: package the VSIX, install it into a throwaway VSCodium profile via the CLI
pnpm test            # both
```

Behaviour that needs the editor (gutter threads, trees, terminals, commands) has an
automated check for development, kept out of `pnpm test` because it opens a VSCodium
window. It finds the editor through the `codium` command on PATH (enable it from
VSCodium's command palette with "Shell Command: Install 'codium' command in PATH");
`CRIT_TEST_EDITOR` overrides that.

```sh
pnpm run check:editor   # test/e2e: extension-host checks inside VSCodium, throwaway profile
                       # CRIT_TEST_KEEP=1 keeps the profile (with --log=trace) for its logs
```

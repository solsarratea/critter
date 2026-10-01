# Crit Review

[crit](https://github.com/tomasz-tomczyk/crit) review comments and stories inside
VSCodium.

## What it does

- Shows every crit comment of the branch as a native thread in the editor gutter and
  keeps them in sync as crit or an agent changes the review file. Threads follow their
  text after edits ("moved") or say "drifted" when it is gone.
- Adds comments from the gutter ("+", then **Add Comment**), replies with **Reply** and
  **Reply & Resolve**, all written through `crit comment` with your git identity.
- Edits or deletes any comment or reply in place (pencil or trash on the comment), and
  resolves or reopens a thread from its title bar: a running crit session takes the
  change over its API, otherwise the review file is rewritten atomically with every
  other field kept.
- Finishes the review from the status bar menu (**Finish review**) when a crit session
  is running: crit computes approval and hands the comments to the waiting agent; the
  status bar says "waiting for agent" until the next round lands. Without a session it
  offers **Start review**, which runs `crit` in a terminal.
- Lists every comment in a "Crit" view, review-level and file-level ones included;
  clicking one opens the file at its lines.
- Lists every file the branch changed against the review base in a "Changes" view, with
  its hunk and open-comment counts; clicking a file opens the side-by-side diff, and
  **Crit: Open Diff Against Review Base** does the same for the file you are in. The
  whole branch diff is also painted in the gutter. The list follows git: a commit,
  checkout or reset refreshes it without a command. On the default branch the base is
  HEAD, so committed files leave the list; on a feature branch the base is the merge
  base, so the list keeps the whole branch diff.
- Hands comments to an agent: **Address comments with agent** in the status bar menu,
  or **Ask Agent** in a thread. The first hand-off starts the agent in a terminal, the
  next ones continue that session; replies come back into the threads.
- Reads crit stories: a "Story" view with prologue, chapters and hunks, `Ctrl+Alt+]` /
  `Ctrl+Alt+[` to walk them, read marks per chapter, and **Crit: Open Story** for a
  markdown preview with a link from every hunk to its line. With no story yet, Open
  Story offers to have the agent write one from the current diff; the files it hands
  the agent live in `.crit/agent/` inside the repo, git-ignored and safe to delete.
- A status bar item with the round, the open count and the story position; click it for
  the menu. **Crit: Show Status** and **Crit: Dump Review** print diagnostics to the
  Crit output channel. Restricted Mode folders are never touched until trusted.

## Commit from the editor

The extension does not commit; use VSCodium's built-in Git support.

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

When the source is at a point you want to use every day, package it and install the
VSIX into your normal VSCodium profile. The installed copy is independent of the
checkout, so you can keep changing the source without touching it.

```sh
pnpm run package                                        # typecheck, bundle, write build/crit-review-<version>.vsix
codium --install-extension build/crit-review-0.1.0.vsix
```

Reload the window afterwards (**Developer: Reload Window**): until then VSCodium keeps
running the previous build, and fixes in the new one do not show. For the next
checkpoint bump `version` in `package.json` first: VSCodium does not replace an
installed extension with one of the same version unless you pass `--force`.
Installing the new VSIX over the old one is the whole upgrade. `pnpm run test:smoke`
does this same flow into a throwaway profile, so it passing means a checkpoint installs.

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

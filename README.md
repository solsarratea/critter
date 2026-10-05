# Critter: crit for VSCodium

Based on [crit](https://github.com/tomasz-tomczyk/crit). Review agent's changes inside 
VSCodium.

## What it does

### Start from diff and changes:

- **Critter: Open Diff Against Review Base** opens the side-by-side diff of the file you
  are in against the review base. The whole branch diff is also painted in the gutter.
- A "Changes" view lists every file the branch changed against that base, with its hunk
  and open-comment counts; clicking a file opens its diff.
- The list follows git: a commit, checkout or reset refreshes it without a command. On
  the default branch the base is HEAD, so committed files leave the list; on a feature
  branch the base is the merge base, so the list keeps the whole branch diff.

### Comments

- Add a comment from the gutter ("+", then **Add Comment**); answer with **Reply** or
  **Reply & Resolve**.
- A "Critter" view lists every comment, review-level and file-level ones included;
  clicking one opens the file at its lines.

### Agent

Comments go to the agent by direct hand-off.

1. Comment in the gutter.
2. Run **Address comments with agent** (every open comment) from the status bar menu,
   or **Ask Agent** on one thread. The first hand-off starts the agent in a "crit agent"
   terminal; later ones are pasted into that running session.
3. The agent makes the changes and replies through `crit comment`; the replies appear
   in the threads.
4. Resolve the threads yourself, and hand off again if more is needed.

The extension does not start or finish crit review sessions. For crit's own round and
approval loop, run `crit` in a terminal;
comments made there still show in the gutter.

### Story mode

- A "Story" view shows the crit story: prologue, chapters and hunks, with read marks
  per chapter. `Ctrl+Alt+]` / `Ctrl+Alt+[` walk the hunks in reading order and
  `Ctrl+Alt+Shift+]` / `[` jump by chapter; the view marks where you are, and the place
  is kept across reloads. `crit.storyInDiff` opens hunks in the diff against the review
  base instead of the file.
- In the files themselves, a read-only note above every hunk of a chapter carries the
  chapter's title and the hunk's number in it; the chapter's first hunk also
  carries the whole brief, so the story reads along with the code without the preview
  open. Each note's header has buttons to walk on from there by hunk or by chapter, and
  one that shows the chapter in the Story view. Collapse a note from its header;
  `crit.storyNotes` turns them all off.
- The view's first line says when the story was written and at which commit, and warns
  when hunks no longer match or new ones are missing from it. **Critter: Update Story**
  (view title, status bar menu, palette) clears it and has the agent write a new one
  from the current diff.
- **Critter: Open Story** opens a markdown preview of the prologue and the chapters. A
  chapter's hunks are not listed there: each chapter has a "Show in Story view" link
  that opens it in the Story view, where its hunks are.
- With no story yet, Open Story offers to have the agent write one from the current
  diff. The story opens in the editor when it lands. The files handed to the agent live in `.crit/agent/` inside the repo, git-ignored and
  safe to delete.

### Status and diagnostics

- A status bar item shows the round, the open count and the story position; click it
  for the menu.
- **Critter: Show Status** and **Critter: Dump Review** print diagnostics to the Critter output
  channel.
- Restricted Mode folders are never touched until trusted.

## Additional: Commit from the editor
Use VSCodium's built-in Git support.

1. Open Source Control: `Ctrl+Shift+G` (the Control key on macOS too, not Cmd), the
   branch icon in the activity bar, or **View: Show Source Control** from the command
   palette (`Cmd+Shift+P`).
2. Type the message in the Git box. The "Critter" entry in the same view has no input box;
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
| `crit.path` | `crit` | Path to the crit executable. User or machine settings only: a repository cannot set it. |
| `crit.baseBranch` | `""` | Branch the diff is measured against before a review exists. Empty detects `origin/HEAD`, `main`, `master`. |
| `crit.agentCommand` | `claude` | Interactive agent CLI started in the terminal. The prompt is written to `.crit/agent/prompt/` and the agent is told to read it: as its last argument on the first hand-off, pasted into the running session afterwards. User or machine settings only: a repository cannot set it. |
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
pnpm run package      # build/critter-<version>.vsix
```

Formatting and lint conventions live in `biome.json`: two-space indent, 120 columns,
double quotes, trailing commas, semicolons, organised imports, no unused variables or
imports, `const` by default, no non-null assertions.

Press F5 in VSCodium to launch an Extension Development Host with the extension loaded
from source. Then open a git repository in that window and run `Critter: Show Status`.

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
pnpm run package                                        # typecheck, bundle, write build/critter-<version>.vsix
codium --install-extension build/critter-0.1.0.vsix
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

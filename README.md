# Critter: crit for VSCodium

<p align="center">
  <img src="media/critter.png" alt="Critter logo" width="400">
</p>

Based on [crit](https://github.com/tomasz-tomczyk/crit). Review agent's changes inside 
VSCodium.

## What it does

### 1. Start from the diff

Three ways to read what changed against the review base:

- **Diff**: the branch diff is painted in the gutter of every file, and **Critter: Open
  Diff Against Review Base** opens the side-by-side diff of the file you are in.
- **Changes**: a "Changes" view lists every changed file with its hunk and open-comment
  counts; click one to open its diff. It follows git, so a commit, checkout or reset
  refreshes it.
- **Story**: a "Story" view groups the hunks into chapters an agent wrote, with a brief
  per chapter shown as a note above its hunks. `Ctrl+Alt+]` / `Ctrl+Alt+[` walk hunk by
  hunk, adding `Shift` jumps by chapter. **Critter: Open Story** previews it, or has the
  agent write one when there is none; **Critter: Update Story** rewrites it when the view
  says it is out of date. The notes follow the Story view: collapse or hide the view and
  they go.

In a repository with no commits, Critter offers to create an empty initial commit as
the diff base. Your files stay uncommitted. **Critter: Create Empty Initial Commit**
does the same after you dismiss the offer.

### 2. Comment while you review

- Hover a line, click "+" in the gutter and **Add Comment**. Each comment is a thread on
  its lines: **Reply**, **Reply & Resolve**, edit, delete, resolve or reopen it there.
- Threads follow their text when the file changes, and are marked "drifted" when the
  text is gone.
- A "Critter" view lists every comment, review-level and file-level ones included; click
  one to jump to its lines. The status bar shows how many are open.

### 3. Hand the comments to an agent

- **Address comments with agent** (status bar menu) sends every open comment; **Ask
  Agent** on a thread sends just that one.
- The first hand-off starts the agent in a "crit agent" terminal; later ones go to that
  same session. That terminal sets `CRIT_PLAN_REVIEW=off`, so a plan the agent writes
  there does not open crit's plan review in the browser.
- The agent changes the code and answers through `crit comment`, so its replies appear
  in the threads. You resolve them, reply where more is needed, and hand off again.
- A later hand-off to the same session sends only what changed: new comments, comments
  where you replied again (your latest reply quoted), and comments the agent never
  answered. Comments the agent answered and you did not reply to are left out. When nothing
  is left to send, Critter says so instead of starting the agent again. Closing the
  terminal starts over at round 1. So does an agent that ended: the next hand-off starts
  a new agent in that terminal. This needs the shell integration of the editor.

Critter does not start or finish crit review rounds; run `crit` in a terminal for
that. Comments made there still show in the gutter.

## Additional: Commit from the editor

Use VSCodium's built-in Source Control view (`Ctrl+Shift+G`). Once the commit lands, the
Changes view empties and the comments and the story go, unless `crit.reviewScope` is `branch`.

## Requirements

- VSCodium 1.93 or newer
- The `crit` binary on PATH, or its location in the `crit.path` setting
- A trusted folder: in Restricted Mode Critter runs neither crit nor git

## Settings

Change them in VSCodium's Settings (`Cmd+,` / `Ctrl+,`, search for "crit") or in
`settings.json`. `crit.path` and `crit.agentCommand` name programs to run, so they are
read from your user settings only; a repository's `.vscode/settings.json` cannot set
them. The others can also be set per workspace.

| Setting | Default | Meaning |
|---|---|---|
| `crit.path` | `crit` | Path to the crit executable. |
| `crit.reviewScope` | `uncommitted` | `uncommitted`: the work since the last commit; a commit clears the comments and the story. `branch`: the whole branch against the base branch, as crit shows it; a commit changes nothing. |
| `crit.baseBranch` | `""` | With the `branch` scope: the branch the diff is measured against before a review exists. Empty detects `origin/HEAD`, `main`, `master`. |
| `crit.agentCommand` | `claude` | Interactive agent CLI started in the terminal, for example `claude` or `codex`. |
| `crit.agentName` | `Claude Code` | Author name the agent is told to use for its replies. |
| `crit.storyNotes` | `true` | Show the story's notes above the hunks in the editor. |
| `crit.storyInDiff` | `false` | Open story hunks in the diff against the review base instead of the plain file. |

## Local development

```sh
pnpm install
pnpm run check        # typecheck, biome, knip
pnpm run package      # typecheck, bundle, write build/critter-<version>.vsix
codium --install-extension build/critter-0.1.0.vsix
```

Or press F5 in VSCodium to launch an Extension Development Host with the extension
loaded from source.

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
  says it is out of date. The existing story stays available until Crit imports its replacement.
  Collapse or hide the Story view to hide the notes.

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

- **Address comments with agent** (status bar menu) sends each open thread that needs the
  agent: a thread with no reply, or a thread where the last reply is not from the agent
  (`crit.agentName`). The latest reply of each thread is quoted. **Ask Agent** on a thread
  sends just that one, also when the agent replied last.
- The first hand-off asks where your agent runs:
  - **Use existing terminal**: pick the terminal of your Claude Code, Codex or other agent
    session. Critter copies a short instruction to the clipboard and shows that terminal.
    Paste the instruction and submit it. Critter never types into a terminal and never
    presses Enter.
  - **Start agent**: Critter starts `crit.agentExecutable` in a new "crit agent" terminal, with
    the instruction as its argument. That terminal sets `CRIT_PLAN_REVIEW=off`, so a plan
    that the agent writes there does not open the plan review of crit in the browser.
- Critter keeps that terminal for the workspace folder, in memory only. The next hand-off
  copies the instruction for it again. Use **Change terminal** or **Disconnect** in the
  message after a hand-off. Closing the terminal or loading the editor again clears the choice.
- The instruction names a new prompt file under `.crit/agent/prompt/`. The agent changes the
  code and answers through `crit comment`, so its replies appear in the threads. You
  resolve them, reply where more is needed, and hand off again.
- Crit holds the review, and your agent holds its own conversation. Critter builds each
  prompt again from the threads as they are now. "Copied" or "Launched" does not mark a
  thread as answered: only a reply of the agent in crit does. A thread that the agent did
  not answer is in the next batch. When no thread needs the agent, Critter says so and stops.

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
`settings.json`. `crit.path` and all `crit.agent*` settings come from user or machine settings.
A repository's
`.vscode/settings.json` cannot set them. The others can also be set per workspace.

| Setting | Default | Meaning |
|---|---|---|
| `crit.path` | `crit` | Path to the crit executable. |
| `crit.reviewScope` | `uncommitted` | `uncommitted`: the work since the last commit; a commit clears the comments and the story. `branch`: the whole branch against the base branch, as crit shows it; a commit changes nothing. |
| `crit.baseBranch` | `""` | With the `branch` scope: the branch the diff is measured against before a review exists. Empty detects `origin/HEAD`, `main`, `master`. |
| `crit.agentExecutable` | `claude` | Program name on PATH (for example `codex`) or full path. Critter launches it directly. |
| `crit.agentArgs` | `[]` | Arguments for `crit.agentExecutable`, one item for each argument. |
| `crit.agentName` | `Claude Code` | Author name the agent is told to use for its replies. Use letters, numbers, spaces, dots, underscores or hyphens. A thread where this author replied last waits for you. |
| `crit.storyNotes` | `true` | Show the story's notes above the hunks in the editor. |
| `crit.storyInDiff` | `false` | Open story hunks in the diff against the review base instead of the plain file. |

### Migrating from `crit.agentCommand`

Critter still accepts a bare program name from the old user setting when
`crit.agentExecutable` is unset. Shell aliases, pipelines and command lines are no
longer supported. For example, replace `claude --model opus` with the following user settings
and remove `crit.agentCommand`.

```json
{
  "crit.agentExecutable": "claude",
  "crit.agentArgs": ["--model", "opus"]
}
```

**Use existing terminal** requires no launch settings.

## Local development

```sh
pnpm install
pnpm run check        # typecheck, biome, knip
pnpm run package      # typecheck, bundle, write build/critter-<version>.vsix
codium --install-extension build/critter-0.1.0.vsix
```

Or press F5 in VSCodium to launch an Extension Development Host with the extension
loaded from source.

### Tests

`pnpm test` is the default. It opens no editor window and needs only Node, pnpm and git.

| Command | What it runs | Needs |
|---|---|---|
| `pnpm test` | The unit, integration and security tests | git |
| `pnpm run test:unit` | The unit tests | nothing more |
| `pnpm run test:integration` | Real git and real review files in temporary folders | git |
| `pnpm run test:smoke` | Packages the VSIX, checks its files against the allowlist and installs it into a temporary profile | the `codium` CLI, `unzip` |
| `pnpm run test:e2e` | The extension in a real VSCodium window | VSCodium, `crit` |
| `pnpm run test:all` | All of the above | VSCodium, `crit` |

Notes:

- The editor runner refuses to start without `--allow-editor` or `ALLOW_EDITOR_TESTS=1`.
  `pnpm run test:e2e` gives that flag.
- On macOS the editor tests open a window. On Linux, run them with `xvfb-run -a`, as CI does.
- The tests use temporary folders and remove them. They do not change this repository.
- CI runs `pnpm run check` and `pnpm test` on Linux and Windows. On Linux it also runs the
  editor tests and the smoke test, with crit and VSCodium at the versions in
  `.github/workflows/ci.yml`.

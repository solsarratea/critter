import * as vscode from "vscode";
import { describeFailure, runStatus, type StatusOutcome } from "./crit/cli";
import { debounceByKey } from "./crit/debounce";
import { commitEdit, isCritComment, showComment } from "./editor/comments";
import { chapterOf } from "./editor/storyTreeModel";
import type { Surfaces } from "./editor/surfaces";
import type { AgentTerminals } from "./editor/terminal";
import {
  type AddressOutcome,
  type AuthorStoryOutcome,
  CritWorkspace,
  type WalkOutcome,
} from "./workspace/critWorkspace";
import { type ContextFailure, INSTALL_URL, type WorkspaceRegistry } from "./workspace/registry";

export type OpenStoryOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "no-story" }
  | { readonly kind: "authoring"; readonly prompt: string; readonly storyPath: string }
  | Exclude<AuthorStoryOutcome, { kind: "ok" }>;

export type OpenDiffOutcome =
  | { readonly kind: "ok"; readonly original: vscode.Uri }
  | { readonly kind: "no-base" }
  | { readonly kind: "no-file" };

export interface Actions {
  openDiff(uri: vscode.Uri): Promise<OpenDiffOutcome | ContextFailure>;
  addressComments(uri: vscode.Uri | undefined, commentId?: string): Promise<AddressOutcome | ContextFailure>;
  walkStory(direction: 1 | -1): Promise<WalkOutcome | ContextFailure>;
  openStory(options?: { author?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
}

export interface CommandDeps {
  readonly output: vscode.OutputChannel;
  readonly registry: WorkspaceRegistry;
  readonly surfaces: Surfaces;
  readonly agentTerminals: AgentTerminals;
}

export function registerCommands(context: vscode.ExtensionContext, deps: CommandDeps): Actions {
  const { output, registry, surfaces, agentTerminals } = deps;
  const refresh = (): void => {
    surfaces.render(registry.active());
  };

  const openDiff: Actions["openDiff"] = (uri) =>
    registry.withWorkspace(uri, async (ws) => {
      const original = ws.originalUri(uri);
      if (original === undefined) {
        void vscode.window.showInformationMessage(
          "Crit: no base commit for this file (not a git repository with commits, or outside the folder).",
        );
        return { kind: "no-base" };
      }
      const name = vscode.workspace.asRelativePath(uri, false);
      await vscode.commands.executeCommand("vscode.diff", original, uri, `${name} (crit base ↔ working tree)`);
      return { kind: "ok", original };
    });

  const addressComments: Actions["addressComments"] = (uri, commentId) =>
    registry.withWorkspace(uri, async (ws) => {
      const outcome = await ws.addressCommand(commentId);
      if (outcome.kind === "ok") agentTerminals.run(ws.folder, outcome.agentCommand, outcome.prompt);
      else if (outcome.kind === "no-comments")
        void vscode.window.showInformationMessage("Crit: no unresolved comments to address.");
      return outcome;
    });

  const revealHunk = (uri: vscode.Uri, newStart: number, newLength: number): Promise<void> =>
    surfaces.revealAndFlash(uri, newStart, newLength);

  const walkStory: Actions["walkStory"] = (direction) =>
    registry.withWorkspace(undefined, async (ws) => {
      const outcome = await ws.story.walk(direction);
      if (outcome.kind === "ok") {
        await revealHunk(
          vscode.Uri.joinPath(ws.folder.uri, outcome.stop.hunk.filePath),
          outcome.stop.hunk.newStart,
          outcome.stop.hunk.newLength ?? 1,
        );
      } else if (outcome.kind === "no-story") {
        void vscode.window.showInformationMessage("Crit: this branch has no story yet.");
      } else {
        void vscode.window.setStatusBarMessage(
          direction === 1 ? "Crit: end of the story" : "Crit: start of the story",
          2000,
        );
      }
      return outcome;
    });

  const confirmAuthoring = async (options: { author?: boolean }): Promise<boolean> => {
    if (options.author === true) return true;
    const author = "Author with agent";
    const choice = await vscode.window.showInformationMessage(
      "Crit: this branch has no story yet. Have the agent write one from the current diff?",
      author,
    );
    return choice === author;
  };

  const openStory: Actions["openStory"] = (options = {}) =>
    registry.withWorkspace(undefined, async (ws) => {
      if (ws.story.resolved !== undefined) {
        await surfaces.showStoryPreview(ws);
        return { kind: "ok" as const };
      }
      if (!(await confirmAuthoring(options))) return { kind: "no-story" as const };
      const outcome = await ws.authorStoryCommand();
      if (outcome.kind !== "ok") return outcome;
      agentTerminals.run(ws.folder, outcome.agentCommand, outcome.prompt);
      void vscode.window.setStatusBarMessage(
        "Crit: the agent is writing the story; the preview opens when it lands.",
        5000,
      );
      return { kind: "authoring" as const, prompt: outcome.prompt, storyPath: outcome.storyPath };
    });

  const menu = async (): Promise<void> => {
    const run = (command: string) => (): Thenable<unknown> => vscode.commands.executeCommand(command);
    const picked = await vscode.window.showQuickPick(
      [
        { label: "$(hubot) Address comments with agent", run: run("crit.addressComments") },
        { label: "$(diff) Open diff against review base", run: run("crit.openDiff") },
        { label: "$(refresh) Refresh comments", run: run("crit.loadComments") },
        { label: "$(info) Show status", run: run("crit.showStatus") },
        { label: "$(list-unordered) Dump review", run: run("crit.dumpReview") },
        { label: "$(book) Open story", run: run("crit.openStory") },
        { label: "$(arrow-right) Next story hunk", run: run("crit.story.nextHunk") },
        { label: "$(arrow-left) Previous story hunk", run: run("crit.story.prevHunk") },
        { label: "$(output) Open Crit output", run: (): void => output.show(true) },
      ],
      { placeHolder: "Crit" },
    );
    await picked?.run();
  };

  const refreshChanges = (uri?: vscode.Uri): void => {
    void registry.active(uri)?.refreshChanges();
  };

  const reanchor = (document: vscode.TextDocument): void => {
    if (document.uri.scheme !== "file") return;
    registry.active(document.uri)?.reanchor(document);
  };
  const reanchorSoon = debounceByKey((document: vscode.TextDocument) => document.uri.toString(), 300, reanchor);

  context.subscriptions.push(
    vscode.commands.registerCommand("crit.menu", menu),
    vscode.commands.registerCommand("crit.revealHunk", async (...args: unknown[]): Promise<void> => {
      const [uri, newStart, newLength] = args;
      if (!(uri instanceof vscode.Uri) || uri.scheme !== "file" || typeof newStart !== "number") return;
      await revealHunk(uri, newStart, typeof newLength === "number" ? newLength : 1);
    }),
    vscode.commands.registerCommand("crit.revealComment", async (...args: unknown[]): Promise<void> => {
      const [uri, id, startLine, endLine] = args;
      if (!(uri instanceof vscode.Uri) || uri.scheme !== "file" || typeof id !== "string") return;
      const first = typeof startLine === "number" ? startLine : 0;
      const lastLine = typeof endLine === "number" ? endLine : first;
      const document = await vscode.workspace.openTextDocument(uri);
      const last = Math.max(0, document.lineCount - 1);
      const start = Math.min(last, Math.max(0, first - 1));
      const end = Math.min(last, Math.max(start, lastLine - 1));
      const range =
        first > 0 ? new vscode.Range(start, 0, end, document.lineAt(end).text.length) : new vscode.Range(0, 0, 0, 0);
      await vscode.window.showTextDocument(document, { selection: range, preserveFocus: false });
      registry.active(uri)?.threads.expand(id);
    }),
    vscode.commands.registerCommand("crit.addressComments", () => addressComments(undefined)),
    vscode.commands.registerCommand("crit.askAgent", (thread: vscode.CommentThread): Promise<unknown> => {
      const ws = registry.current(true, thread.uri);
      const id = ws instanceof CritWorkspace ? ws.threads.identify(thread)?.id : undefined;
      if (id === undefined) return Promise.resolve({ kind: "unknown-thread" as const });
      return addressComments(thread.uri, id);
    }),
    vscode.commands.registerCommand("crit.openDiff", (target?: unknown): Promise<unknown> => {
      const uri = target instanceof vscode.Uri ? target : vscode.window.activeTextEditor?.document.uri;
      if (uri === undefined) {
        void vscode.commands.executeCommand("crit.changes.focus");
        return Promise.resolve({ kind: "no-file" as const });
      }
      return openDiff(uri);
    }),
    vscode.commands.registerCommand("crit.changes.refresh", () => refreshChanges()),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (document.uri.scheme === "file") refreshChanges(document.uri);
    }),
    vscode.commands.registerCommand("crit.createComment", (input: vscode.CommentReply): Promise<unknown> => {
      const { thread, text } = input;
      return registry.withWorkspace(
        thread.uri,
        (ws) => ws.addComment(thread.uri, thread.range, text, thread),
        () => thread.dispose(),
      );
    }),
    vscode.commands.registerCommand(
      "crit.reply",
      (input: vscode.CommentReply): Promise<unknown> =>
        registry.withWorkspace(input.thread.uri, (ws) => ws.reply(input.thread, input.text, false)),
    ),
    vscode.commands.registerCommand(
      "crit.replyResolve",
      (input: vscode.CommentReply): Promise<unknown> =>
        registry.withWorkspace(input.thread.uri, (ws) => ws.reply(input.thread, input.text, true)),
    ),
    vscode.commands.registerCommand("crit.editComment", (comment: unknown): void => {
      if (isCritComment(comment)) showComment(comment, vscode.CommentMode.Editing);
    }),
    vscode.commands.registerCommand("crit.cancelEditComment", (comment: unknown): void => {
      if (isCritComment(comment)) showComment(comment, vscode.CommentMode.Preview);
    }),
    vscode.commands.registerCommand("crit.saveComment", (comment: unknown): Promise<unknown> => {
      if (!isCritComment(comment)) return Promise.resolve({ kind: "unknown-comment" as const });
      return commitEdit(comment, (body) =>
        registry.withWorkspace(comment.parent.uri, (ws) => ws.editComment(comment.critId, body)),
      );
    }),
    registry.registerWorkspaceCommand("crit.loadComments", (ws) => ws.loadComments()),
    registry.registerWorkspaceCommand("crit.showStatus", async (ws): Promise<StatusOutcome> => {
      const outcome = await runStatus({ critPath: ws.critPath, cwd: ws.folder.uri.fsPath });
      output.appendLine(formatStatus(ws.folder.name, outcome));
      return outcome;
    }),
    registry.registerWorkspaceCommand("crit.dumpReview", (ws) => ws.dumpReview()),
    vscode.commands.registerCommand("crit.openStory", () => openStory()),
    vscode.commands.registerCommand("crit.story.nextHunk", () => walkStory(1)),
    vscode.commands.registerCommand("crit.story.prevHunk", () => walkStory(-1)),
    vscode.commands.registerCommand("crit.story.toggleChapterRead", (node: unknown): Promise<unknown> => {
      const chapter = chapterOf(node);
      if (chapter === undefined) return Promise.resolve(undefined);
      return registry.withWorkspace(undefined, async (ws) => {
        await ws.story.setChapterRead(chapter.id, !chapter.read);
        return { kind: "ok" as const };
      });
    }),
    vscode.window.onDidChangeActiveTextEditor(refresh),
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    vscode.workspace.onDidGrantWorkspaceTrust(refresh),
    vscode.workspace.onDidOpenTextDocument(reanchor),
    vscode.workspace.onDidChangeTextDocument((event) => reanchorSoon.call(event.document)),
    reanchorSoon,
  );

  refresh();
  return { openDiff, addressComments, walkStory, openStory };
}

function formatStatus(folderName: string, outcome: StatusOutcome): string {
  const head = `[${new Date().toISOString()}] crit status in ${folderName}`;
  switch (outcome.kind) {
    case "missing-binary":
      return `${head}: ${describeFailure(outcome)}. Install crit (${INSTALL_URL}) or set crit.path.`;
    case "failed":
      return `${head}: ${describeFailure(outcome)}`;
    case "ok": {
      const s = outcome.status;
      const lines = [
        head,
        `  vcs:          ${s.vcs || "(none)"}`,
        `  branch:       ${s.branch || "(none)"}`,
        `  review file:  ${s.reviewFile ?? "(ambiguous)"}${s.reviewFileExists ? "" : " (not created yet)"}`,
        `  round:        ${s.round ?? "-"}`,
        `  comments:     ${s.comments ? `${s.comments.unresolved} open, ${s.comments.resolved} resolved` : "-"}`,
        `  daemon:       ${s.daemon.running ? `running (pid ${s.daemon.pid}, port ${s.daemon.port})` : "not running"}`,
        `  sessions:     ${s.sessions.length}`,
      ];
      if (s.note) lines.push(`  note:         ${s.note}`);
      return lines.join("\n");
    }
  }
}

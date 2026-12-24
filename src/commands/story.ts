import * as vscode from "vscode";
import { errorMessage } from "../crit/errors";
import { type AuthorStoryOutcome, prepareStory } from "../crit/storyAuthor";
import type { NoteAt } from "../editor/story/storyNoteThreads";
import { chapterOf } from "../editor/story/storyTreeModel";
import type { CritWorkspace, WalkBy, WalkDirection, WalkOutcome } from "../workspace/critWorkspace";
import type { ContextFailure } from "../workspace/registry";
import type { CommandDeps } from "./deps";

export type OpenStoryOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "no-story" }
  | { readonly kind: "authoring"; readonly prompt: string; readonly storyPath: string }
  | Exclude<AuthorStoryOutcome, { kind: "ok" }>;

export interface StoryActions {
  walkStory(direction: WalkDirection, by?: WalkBy): Promise<WalkOutcome | ContextFailure>;
  openStory(options?: { author?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
  updateStory(options?: { confirm?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
}

/** Story reading and authoring: preview, hunk walker, read marks, agent hand-off. */
export function storyCommands({ registry, ui, agentTerminals, storyNotes }: CommandDeps): {
  actions: StoryActions;
  disposables: vscode.Disposable[];
} {
  const revealHunk = (uri: vscode.Uri, newStart: number, newLength: number): Promise<void> => {
    const inDiff = vscode.workspace.getConfiguration("crit", uri).get<boolean>("storyInDiff", false);
    const original = inDiff ? registry.active(uri)?.originalUri(uri) : undefined;
    return ui.revealAndFlash(uri, newStart, newLength, original);
  };

  const showWalk = async (ws: CritWorkspace, outcome: WalkOutcome, direction: WalkDirection): Promise<WalkOutcome> => {
    if (outcome.kind === "ok") {
      await revealHunk(
        vscode.Uri.joinPath(ws.folder.uri, outcome.stop.hunk.filePath),
        outcome.stop.hunk.newStart,
        outcome.stop.hunk.newLength ?? 1,
      );
      void ui.storyTree.revealStop(outcome.stop);
    } else if (outcome.kind === "no-story") {
      void vscode.window.showInformationMessage("Critter: this branch has no story yet.");
    } else {
      void vscode.window.setStatusBarMessage(
        direction === 1 ? "Critter: end of the story" : "Critter: start of the story",
        2000,
      );
    }
    return outcome;
  };

  const walkStory: StoryActions["walkStory"] = (direction, by = "hunk") =>
    registry.withWorkspace(undefined, async (ws) => showWalk(ws, await ws.story.walk(direction, by), direction));

  const noteWorkspace = (thread: unknown): [CritWorkspace, NoteAt] | undefined => {
    const at = storyNotes.hunkOf(thread);
    const ws = at === undefined ? undefined : registry.get(at.folder.uri);
    return at === undefined || ws === undefined ? undefined : [ws, at];
  };

  const walkFromNote = async (thread: unknown, direction: WalkDirection, by: WalkBy = "hunk"): Promise<void> => {
    const found = noteWorkspace(thread);
    if (found === undefined) return;
    const [ws, at] = found;
    await showWalk(ws, await ws.story.walkFrom(at, direction, by), direction);
  };

  const showInTree = async (thread: unknown): Promise<void> => {
    const found = noteWorkspace(thread);
    if (found === undefined) return;
    const [ws, at] = found;
    await ws.story.locate(at);
    await vscode.commands.executeCommand("crit.story.focus");
    await ui.storyTree.revealChapter(at.chapterId, true);
  };

  const confirmAuthoring = async (options: { author?: boolean }): Promise<boolean> => {
    if (options.author === true) return true;
    const author = "Author with agent";
    const choice = await vscode.window.showInformationMessage(
      "Critter: this branch has no story yet. Have the agent write one from the current diff?",
      author,
    );
    return choice === author;
  };

  const handToAgent = async (ws: CritWorkspace): Promise<OpenStoryOutcome> => {
    const outcome = await prepareStory(ws.critPath, ws.folder.uri.fsPath, ws.review?.story !== undefined);
    if (outcome.kind !== "ok") return outcome;
    // a new agent each time: a story does not go to the terminal of the review
    const launched = agentTerminals.launch(ws.folder, outcome.prompt);
    if (launched.kind === "failed") return launched;
    ws.expectAuthoredStory();
    void vscode.window.setStatusBarMessage(
      "Critter: the agent is writing the story; the preview opens when it lands.",
      5000,
    );
    return { kind: "authoring" as const, prompt: outcome.prompt, storyPath: outcome.storyPath };
  };

  const authorIfConfirmed = async (ws: CritWorkspace, options: { author?: boolean }): Promise<OpenStoryOutcome> =>
    (await confirmAuthoring(options)) ? handToAgent(ws) : { kind: "no-story" as const };

  const openStory: StoryActions["openStory"] = (options = {}) =>
    registry.withWorkspace(undefined, async (ws) => {
      if (ws.story.resolved !== undefined) {
        try {
          await ui.showStoryPreview(ws);
        } catch (error: unknown) {
          return { kind: "failed" as const, message: `cannot open the story preview: ${errorMessage(error)}` };
        }
        return { kind: "ok" as const };
      }
      return authorIfConfirmed(ws, options);
    });

  const updateStory: StoryActions["updateStory"] = (options = {}) =>
    registry.withWorkspace(undefined, async (ws) => {
      const resolved = ws.story.resolved;
      if (resolved === undefined) return authorIfConfirmed(ws, { author: options.confirm === false });
      if (options.confirm !== false) {
        const fresh = resolved.freshness;
        const state =
          fresh?.outdated === undefined
            ? "This story still matches the diff."
            : `This story is out of date: ${fresh.outdated}.`;
        const written = fresh === undefined ? "" : ` ${fresh.written}.`;
        const rewrite = "Update story";
        const choice = await vscode.window.showInformationMessage(
          `Critter: ${state}${written} The existing story stays until the agent imports its replacement.`,
          rewrite,
        );
        if (choice !== rewrite) return { kind: "no-story" as const };
      }
      return handToAgent(ws);
    });

  return {
    actions: { walkStory, openStory, updateStory },
    disposables: [
      vscode.commands.registerCommand("crit.revealHunk", async (...args: unknown[]): Promise<void> => {
        const [uri, newStart, newLength] = args;
        if (!(uri instanceof vscode.Uri) || uri.scheme !== "file" || typeof newStart !== "number") return;
        await revealHunk(uri, newStart, typeof newLength === "number" ? newLength : 1);
      }),
      vscode.commands.registerCommand("crit.openStory", () => openStory()),
      vscode.commands.registerCommand("crit.updateStory", () => updateStory()),
      vscode.commands.registerCommand("crit.story.nextHunk", () => walkStory(1)),
      vscode.commands.registerCommand("crit.story.prevHunk", () => walkStory(-1)),
      vscode.commands.registerCommand("crit.story.nextChapter", () => walkStory(1, "chapter")),
      vscode.commands.registerCommand("crit.story.prevChapter", () => walkStory(-1, "chapter")),
      vscode.commands.registerCommand("crit.story.nextHunkFrom", (thread: unknown) => walkFromNote(thread, 1)),
      vscode.commands.registerCommand("crit.story.prevHunkFrom", (thread: unknown) => walkFromNote(thread, -1)),
      vscode.commands.registerCommand("crit.story.nextChapterFrom", (thread: unknown) =>
        walkFromNote(thread, 1, "chapter"),
      ),
      vscode.commands.registerCommand("crit.story.prevChapterFrom", (thread: unknown) =>
        walkFromNote(thread, -1, "chapter"),
      ),
      vscode.commands.registerCommand("crit.story.showInTree", (thread: unknown) => showInTree(thread)),
      vscode.commands.registerCommand("crit.story.toggleChapterRead", (node: unknown): Promise<unknown> => {
        const chapter = chapterOf(node);
        if (chapter === undefined) return Promise.resolve(undefined);
        return registry.withWorkspace(undefined, async (ws) => {
          await ws.story.setChapterRead(chapter.id, !chapter.read);
          return { kind: "ok" as const };
        });
      }),
    ],
  };
}

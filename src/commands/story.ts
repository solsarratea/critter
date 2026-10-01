import * as vscode from "vscode";
import { chapterOf } from "../editor/ui/storyTreeModel";
import type { AuthorStoryOutcome, WalkOutcome } from "../workspace/critWorkspace";
import type { ContextFailure } from "../workspace/registry";
import type { CommandDeps } from "./deps";

export type OpenStoryOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "no-story" }
  | { readonly kind: "authoring"; readonly prompt: string; readonly storyPath: string }
  | Exclude<AuthorStoryOutcome, { kind: "ok" }>;

export interface StoryActions {
  walkStory(direction: 1 | -1): Promise<WalkOutcome | ContextFailure>;
  openStory(options?: { author?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
}

/** Story reading and authoring: preview, hunk walker, read marks, agent hand-off. */
export function storyCommands({ registry, ui, agentTerminals }: CommandDeps): {
  actions: StoryActions;
  disposables: vscode.Disposable[];
} {
  const revealHunk = (uri: vscode.Uri, newStart: number, newLength: number): Promise<void> =>
    ui.revealAndFlash(uri, newStart, newLength);

  const walkStory: StoryActions["walkStory"] = (direction) =>
    registry.withWorkspace(undefined, async (ws) => {
      const outcome = await ws.story.walk(direction);
      if (outcome.kind === "ok") {
        await revealHunk(
          vscode.Uri.joinPath(ws.folder.uri, outcome.stop.hunk.filePath),
          outcome.stop.hunk.newStart,
          outcome.stop.hunk.newLength ?? 1,
        );
      } else if (outcome.kind === "no-story") {
        void vscode.window.showInformationMessage("Critter: this branch has no story yet.");
      } else {
        void vscode.window.setStatusBarMessage(
          direction === 1 ? "Critter: end of the story" : "Critter: start of the story",
          2000,
        );
      }
      return outcome;
    });

  const confirmAuthoring = async (options: { author?: boolean }): Promise<boolean> => {
    if (options.author === true) return true;
    const author = "Author with agent";
    const choice = await vscode.window.showInformationMessage(
      "Critter: this branch has no story yet. Have the agent write one from the current diff?",
      author,
    );
    return choice === author;
  };

  const openStory: StoryActions["openStory"] = (options = {}) =>
    registry.withWorkspace(undefined, async (ws) => {
      if (ws.story.resolved !== undefined) {
        await ui.showStoryPreview(ws);
        return { kind: "ok" as const };
      }
      if (!(await confirmAuthoring(options))) return { kind: "no-story" as const };
      const outcome = await ws.authorStoryCommand();
      if (outcome.kind !== "ok") return outcome;
      agentTerminals.run(ws.folder, outcome.agentCommand, outcome.prompt);
      void vscode.window.setStatusBarMessage(
        "Critter: the agent is writing the story; the preview opens when it lands.",
        5000,
      );
      return { kind: "authoring" as const, prompt: outcome.prompt, storyPath: outcome.storyPath };
    });

  return {
    actions: { walkStory, openStory },
    disposables: [
      vscode.commands.registerCommand("crit.revealHunk", async (...args: unknown[]): Promise<void> => {
        const [uri, newStart, newLength] = args;
        if (!(uri instanceof vscode.Uri) || uri.scheme !== "file" || typeof newStart !== "number") return;
        await revealHunk(uri, newStart, typeof newLength === "number" ? newLength : 1);
      }),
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
    ],
  };
}

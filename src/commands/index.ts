import * as vscode from "vscode";
import { type CommentActions, commentCommands } from "./comments";
import type { CommandDeps } from "./deps";
import { type DiffActions, diffCommands } from "./diff";
import { type ReviewActions, reviewCommands } from "./review";
import { type StoryActions, storyCommands } from "./story";

export type { CommandDeps } from "./deps";
export type { OpenDiffOutcome } from "./diff";
export type { OpenStoryOutcome } from "./story";

export type Actions = DiffActions & CommentActions & StoryActions & ReviewActions;

/** Registers every command and editor listener; the returned actions back the extension API. */
export function registerCommands(context: vscode.ExtensionContext, deps: CommandDeps): Actions {
  const { registry, surfaces } = deps;
  const refresh = (): void => {
    surfaces.render(registry.active());
  };
  const areas = [diffCommands(deps), commentCommands(deps), storyCommands(deps), reviewCommands(deps)] as const;
  context.subscriptions.push(
    ...areas.flatMap((area) => area.disposables),
    vscode.window.onDidChangeActiveTextEditor(refresh),
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    vscode.workspace.onDidGrantWorkspaceTrust(refresh),
  );
  refresh();
  const [diff, comments, story, review] = areas;
  return { ...diff.actions, ...comments.actions, ...story.actions, ...review.actions };
}

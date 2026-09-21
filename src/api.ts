import type * as vscode from "vscode";
import type { Actions, OpenDiffOutcome, OpenStoryOutcome } from "./commands";
import type { ThreadSummary } from "./editor/comments";
import type { ResolvedStory } from "./editor/storyTreeModel";
import type { Surfaces } from "./editor/surfaces";
import {
  type AddCommentOutcome,
  type AddressOutcome,
  CritWorkspace,
  type ReplyOutcome,
  type WalkOutcome,
} from "./workspace/critWorkspace";
import type { ContextFailure, WorkspaceRegistry } from "./workspace/registry";

export interface CritApi {
  threads(): readonly ThreadSummary[];
  addComment(uri: vscode.Uri, range: vscode.Range, body: string): Promise<AddCommentOutcome | ContextFailure>;
  reply(commentId: string, body: string, resolve: boolean): Promise<ReplyOutcome | ContextFailure>;
  statusBarText(): string;
  baseRef(uri: vscode.Uri): string | undefined;
  originalUri(uri: vscode.Uri): vscode.Uri | undefined;
  openDiff(uri: vscode.Uri): Promise<OpenDiffOutcome | ContextFailure>;
  addressComments(commentId?: string): Promise<AddressOutcome | ContextFailure>;
  treeSnapshot(): readonly string[];
  resolvedStory(): ResolvedStory | undefined;
  storySnapshot(): readonly string[];
  walkStory(direction: 1 | -1): Promise<WalkOutcome | ContextFailure>;
  storyMarkdown(): string | undefined;
  openStory(options?: { author?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
}

export function createApi(registry: WorkspaceRegistry, surfaces: Surfaces, actions: Actions): CritApi {
  const workspace = (uri?: vscode.Uri): CritWorkspace | undefined => {
    const ws = registry.current(false, uri);
    return ws instanceof CritWorkspace ? ws : undefined;
  };
  return {
    threads: () => registry.all().flatMap((ws) => ws.summaries()),
    addComment: (uri, range, body) => registry.withWorkspace(uri, (ws) => ws.addComment(uri, range, body)),
    reply: (commentId, body, resolve) =>
      registry.withWorkspace(undefined, (ws) => ws.replyById(commentId, body, resolve)),
    statusBarText: () => surfaces.statusBar.text,
    baseRef: (uri) => workspace(uri)?.baseRef,
    originalUri: (uri) => workspace(uri)?.originalUri(uri),
    openDiff: actions.openDiff,
    addressComments: (commentId) => actions.addressComments(undefined, commentId),
    treeSnapshot: () => surfaces.tree.snapshot(),
    resolvedStory: () => workspace()?.story,
    storySnapshot: () => surfaces.storyTree.snapshot(),
    walkStory: actions.walkStory,
    storyMarkdown: () => workspace()?.renderStory(),
    openStory: actions.openStory,
  };
}

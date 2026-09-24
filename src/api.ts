import type * as vscode from "vscode";
import type { Actions, OpenDiffOutcome, OpenStoryOutcome } from "./commands";
import type { ThreadSummary } from "./editor/comments";
import type { ResolvedStory } from "./editor/storyTreeModel";
import type { Surfaces } from "./editor/surfaces";
import type {
  AddCommentOutcome,
  AddressOutcome,
  CommentChangeOutcome,
  CritWorkspace,
  FinishOutcome,
  ReplyOutcome,
  WalkOutcome,
} from "./workspace/critWorkspace";
import type { ContextFailure, WorkspaceRegistry } from "./workspace/registry";

export interface CritApi {
  threads(): readonly ThreadSummary[];
  addComment(uri: vscode.Uri, range: vscode.Range, body: string): Promise<AddCommentOutcome | ContextFailure>;
  reply(commentId: string, body: string, resolve: boolean): Promise<ReplyOutcome | ContextFailure>;
  editComment(commentId: string, body: string): Promise<CommentChangeOutcome | ContextFailure>;
  deleteComment(commentId: string): Promise<CommentChangeOutcome | ContextFailure>;
  setResolved(commentId: string, resolved: boolean): Promise<CommentChangeOutcome | ContextFailure>;
  finishReview(): Promise<FinishOutcome | ContextFailure>;
  statusBarText(): string;
  baseRef(uri: vscode.Uri): string | undefined;
  originalUri(uri: vscode.Uri): vscode.Uri | undefined;
  openDiff(uri: vscode.Uri): Promise<OpenDiffOutcome | ContextFailure>;
  addressComments(commentId?: string): Promise<AddressOutcome | ContextFailure>;
  treeSnapshot(): readonly string[];
  changesSnapshot(): readonly string[];
  refreshChanges(): Promise<void>;
  resolvedStory(): ResolvedStory | undefined;
  storySnapshot(): readonly string[];
  walkStory(direction: 1 | -1): Promise<WalkOutcome | ContextFailure>;
  storyMarkdown(): string | undefined;
  openStory(options?: { author?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
}

export function createApi(registry: WorkspaceRegistry, surfaces: Surfaces, actions: Actions): CritApi {
  const workspace = (uri?: vscode.Uri): CritWorkspace | undefined => registry.active(uri);
  return {
    threads: () => registry.all().flatMap((ws) => ws.threads.summaries()),
    addComment: (uri, range, body) => registry.withWorkspace(uri, (ws) => ws.comments.add(uri, range, body)),
    reply: (commentId, body, resolve) =>
      registry.withWorkspace(undefined, (ws) => ws.comments.replyById(commentId, body, resolve)),
    editComment: (commentId, body) => registry.withWorkspace(undefined, (ws) => ws.comments.edit(commentId, body)),
    deleteComment: (commentId) => registry.withWorkspace(undefined, (ws) => ws.comments.delete(commentId)),
    setResolved: (commentId, resolved) =>
      registry.withWorkspace(undefined, (ws) => ws.comments.setResolved(commentId, resolved)),
    finishReview: actions.finishReview,
    statusBarText: () => surfaces.statusBar.text,
    baseRef: (uri) => workspace(uri)?.baseRef,
    originalUri: (uri) => workspace(uri)?.originalUri(uri),
    openDiff: actions.openDiff,
    addressComments: (commentId) => actions.addressComments(undefined, commentId),
    treeSnapshot: () => surfaces.tree.snapshot(),
    changesSnapshot: () => surfaces.changes.snapshot(),
    refreshChanges: async () => {
      await workspace()?.refreshChanges();
    },
    resolvedStory: () => workspace()?.story.resolved,
    storySnapshot: () => surfaces.storyTree.snapshot(),
    walkStory: actions.walkStory,
    storyMarkdown: () => workspace()?.story.render(),
    openStory: actions.openStory,
  };
}

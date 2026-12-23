import type * as vscode from "vscode";
import type { Actions, AddressResult, OpenDiffOutcome, OpenStoryOutcome, WalkChangesOutcome } from "./commands";
import type { ThreadSummary } from "./editor/comments/commentRenderer";
import type { EditorUI } from "./editor/editorUi";
import type { ResolvedStory } from "./editor/story/resolvedStory";
import type { AgentChoice } from "./editor/terminal";
import type {
  AddCommentOutcome,
  CommentChangeOutcome,
  CritWorkspace,
  ReplyOutcome,
  WalkDirection,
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
  statusBarText(): string;
  baseRef(uri: vscode.Uri): string | undefined;
  originalUri(uri: vscode.Uri): vscode.Uri | undefined;
  openDiff(uri: vscode.Uri): Promise<OpenDiffOutcome | ContextFailure>;
  /** `answer` answers the terminal question when Critter asks it, so that a test needs no quick pick. */
  addressComments(commentId?: string, answer?: AgentChoice): Promise<AddressResult | ContextFailure>;
  treeSnapshot(): readonly string[];
  changesSnapshot(): readonly string[];
  refreshChanges(): Promise<void>;
  walkChanges(direction: WalkDirection): Promise<WalkChangesOutcome | ContextFailure>;
  resolvedStory(): ResolvedStory | undefined;
  storySnapshot(): readonly string[];
  walkStory(direction: WalkDirection): Promise<WalkOutcome | ContextFailure>;
  storyMarkdown(): string | undefined;
  openStory(options?: { author?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
  updateStory(options?: { confirm?: boolean }): Promise<OpenStoryOutcome | ContextFailure>;
}

export function createApi(registry: WorkspaceRegistry, ui: EditorUI, actions: Actions): CritApi {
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
    statusBarText: () => ui.statusBar.text,
    baseRef: (uri) => workspace(uri)?.baseRef,
    originalUri: (uri) => workspace(uri)?.originalUri(uri),
    openDiff: actions.openDiff,
    addressComments: (commentId, answer) =>
      actions.addressComments(undefined, commentId, answer === undefined ? {} : { answer }),
    treeSnapshot: () => ui.tree.snapshot(),
    changesSnapshot: () => ui.changes.snapshot(),
    refreshChanges: async () => {
      await workspace()?.refreshChanges();
    },
    walkChanges: actions.walkChanges,
    resolvedStory: () => workspace()?.story.resolved,
    storySnapshot: () => ui.storyTree.snapshot(),
    walkStory: actions.walkStory,
    storyMarkdown: () => workspace()?.story.render(),
    openStory: actions.openStory,
    updateStory: actions.updateStory,
  };
}

import * as vscode from "vscode";
import type { Failed } from "../crit/cli";
import { debounceByKey } from "../crit/debounce";
import {
  type CritComment,
  commitEdit,
  isCommentReply,
  isCommentThread,
  isCritComment,
  showComment,
} from "../editor/comments/commentRenderer";
import type { AgentChoice } from "../editor/terminal";
import { type AddressOutcome, CritWorkspace } from "../workspace/critWorkspace";
import type { ContextFailure } from "../workspace/registry";
import type { CommandDeps } from "./deps";

export type AddressResult =
  | (Extract<AddressOutcome, { readonly kind: "ok" }> & { readonly delivery: "copied" | "launched" })
  | Exclude<AddressOutcome, { readonly kind: "ok" }>
  | { readonly kind: "cancelled" }
  | Failed;

export interface CommentActions {
  addressComments(
    uri: vscode.Uri | undefined,
    commentId?: string,
    options?: { readonly reselect?: boolean; readonly answer?: AgentChoice },
  ): Promise<AddressResult | ContextFailure>;
}

/** Gutter threads: add, reply, edit, delete, resolve, reveal, re-anchor, hand to the agent. */
export function commentCommands({ registry, agentTerminals }: CommandDeps): {
  actions: CommentActions;
  disposables: vscode.Disposable[];
} {
  // each request builds the prompt again from the review as it is now
  const addressComments: CommentActions["addressComments"] = (uri, commentId, options = {}) =>
    registry.withWorkspace(uri, async (ws): Promise<AddressResult> => {
      const built = await ws.addressCommand(commentId);
      if (built.kind === "no-comments") {
        void vscode.window.showInformationMessage("Critter: no unresolved comments to address.");
      } else if (built.kind === "awaiting-reviewer") {
        void vscode.window.showInformationMessage(
          `Critter: the agent replied last on ${built.ids.length === 1 ? "the open comment" : `all ${built.ids.length} open comments`}. Reply in the thread or resolve it before the next hand-off.`,
        );
      }
      if (built.kind !== "ok") return built;
      const handed = await agentTerminals.handOff(ws.folder, built.prompt, options);
      if (handed.kind === "cancelled" || handed.kind === "failed") return handed;
      const changeTerminal = "Change terminal";
      const disconnect = "Disconnect";
      const message =
        handed.kind === "copied"
          ? `Critter: copied. Paste the instruction into "${handed.terminal}" and submit it.`
          : `Critter: launched the agent in a new terminal. The next hand-off copies the instruction for it.`;
      void vscode.window.showInformationMessage(message, changeTerminal, disconnect).then((choice) => {
        if (choice === changeTerminal) void addressComments(ws.folder.uri, commentId, { reselect: true });
        if (choice === disconnect) agentTerminals.disconnect(ws.folder);
      });
      return { ...built, delivery: handed.kind };
    });

  const deleteComment = async (comment: CritComment): Promise<unknown> => {
    const isRoot = comment.parent.comments[0] === comment;
    const remove = "Delete";
    const choice = await vscode.window.showWarningMessage(
      isRoot ? "Critter: delete this comment and its replies?" : "Critter: delete this reply?",
      { modal: true },
      remove,
    );
    if (choice !== remove) return undefined;
    return registry.withWorkspace(comment.parent.uri, (ws) => ws.comments.delete(comment.critId));
  };

  const setThreadResolved = (thread: vscode.CommentThread, resolved: boolean): Promise<unknown> =>
    registry.withWorkspace(thread.uri, async (ws) => {
      const id = ws.threads.identify(thread)?.id;
      return id === undefined ? { kind: "unknown-thread" as const } : ws.comments.setResolved(id, resolved);
    });

  const reanchor = (document: vscode.TextDocument): void => {
    if (document.uri.scheme !== "file") return;
    registry.active(document.uri)?.reanchor(document);
  };
  const reanchorSoon = debounceByKey((document: vscode.TextDocument) => document.uri.toString(), 300, reanchor);

  // Every comment command checks its argument: a keybinding or another extension can pass nothing.
  const onComment = (id: string, run: (comment: CritComment) => unknown): vscode.Disposable =>
    vscode.commands.registerCommand(id, (comment: unknown): unknown =>
      isCritComment(comment) ? run(comment) : { kind: "unknown-comment" as const },
    );
  const onThread = (id: string, run: (thread: vscode.CommentThread) => unknown): vscode.Disposable =>
    vscode.commands.registerCommand(id, (thread: unknown): unknown =>
      isCommentThread(thread) ? run(thread) : { kind: "unknown-thread" as const },
    );
  const onReply = (id: string, run: (input: vscode.CommentReply) => unknown): vscode.Disposable =>
    vscode.commands.registerCommand(id, (input: unknown): unknown =>
      isCommentReply(input) ? run(input) : { kind: "unknown-thread" as const },
    );

  return {
    actions: { addressComments },
    disposables: [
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
      onThread("crit.askAgent", (thread) => {
        const ws = registry.current(true, thread.uri);
        const id = ws instanceof CritWorkspace ? ws.threads.identify(thread)?.id : undefined;
        if (id === undefined) return Promise.resolve({ kind: "unknown-thread" as const });
        return addressComments(thread.uri, id);
      }),
      onReply("crit.createComment", ({ thread, text }) =>
        registry.withWorkspace(
          thread.uri,
          (ws) => ws.comments.add(thread.uri, thread.range, text, thread),
          () => thread.dispose(),
        ),
      ),
      onReply("crit.reply", ({ thread, text }) =>
        registry.withWorkspace(thread.uri, (ws) => ws.comments.reply(thread, text, false)),
      ),
      onReply("crit.replyResolve", ({ thread, text }) =>
        registry.withWorkspace(thread.uri, (ws) => ws.comments.reply(thread, text, true)),
      ),
      onComment("crit.editComment", (comment) => showComment(comment, vscode.CommentMode.Editing)),
      onComment("crit.cancelEditComment", (comment) => showComment(comment, vscode.CommentMode.Preview)),
      onComment("crit.saveComment", (comment) =>
        commitEdit(comment, (body) =>
          registry.withWorkspace(comment.parent.uri, (ws) => ws.comments.edit(comment.critId, body)),
        ),
      ),
      onComment("crit.deleteComment", deleteComment),
      onThread("crit.resolve", (thread) => setThreadResolved(thread, true)),
      onThread("crit.unresolve", (thread) => setThreadResolved(thread, false)),
      vscode.workspace.onDidOpenTextDocument(reanchor),
      vscode.workspace.onDidChangeTextDocument((event) => reanchorSoon.call(event.document)),
      reanchorSoon,
    ],
  };
}

import * as vscode from "vscode";
import { debounceByKey } from "../crit/debounce";
import { type CritComment, commitEdit, isCritComment, showComment } from "../editor/comments/commentRenderer";
import { type AddressOutcome, CritWorkspace } from "../workspace/critWorkspace";
import type { ContextFailure } from "../workspace/registry";
import type { CommandDeps } from "./deps";

export interface CommentActions {
  addressComments(uri: vscode.Uri | undefined, commentId?: string): Promise<AddressOutcome | ContextFailure>;
}

/** Gutter threads: add, reply, edit, delete, resolve, reveal, re-anchor, hand to the agent. */
export function commentCommands({ registry, agentTerminals }: CommandDeps): {
  actions: CommentActions;
  disposables: vscode.Disposable[];
} {
  const addressComments: CommentActions["addressComments"] = (uri, commentId) =>
    registry.withWorkspace(uri, async (ws) => {
      const outcome = await ws.addressCommand(commentId);
      if (outcome.kind === "ok") agentTerminals.run(ws.folder, outcome.agentCommand, outcome.prompt);
      else if (outcome.kind === "no-comments")
        void vscode.window.showInformationMessage("Critter: no unresolved comments to address.");
      return outcome;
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

  const onComment = (id: string, run: (comment: CritComment) => unknown): vscode.Disposable =>
    vscode.commands.registerCommand(id, (comment: unknown): unknown =>
      isCritComment(comment) ? run(comment) : { kind: "unknown-comment" as const },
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
      vscode.commands.registerCommand("crit.askAgent", (thread: vscode.CommentThread): Promise<unknown> => {
        const ws = registry.current(true, thread.uri);
        const id = ws instanceof CritWorkspace ? ws.threads.identify(thread)?.id : undefined;
        if (id === undefined) return Promise.resolve({ kind: "unknown-thread" as const });
        return addressComments(thread.uri, id);
      }),
      vscode.commands.registerCommand("crit.createComment", (input: vscode.CommentReply): Promise<unknown> => {
        const { thread, text } = input;
        return registry.withWorkspace(
          thread.uri,
          (ws) => ws.comments.add(thread.uri, thread.range, text, thread),
          () => thread.dispose(),
        );
      }),
      vscode.commands.registerCommand(
        "crit.reply",
        (input: vscode.CommentReply): Promise<unknown> =>
          registry.withWorkspace(input.thread.uri, (ws) => ws.comments.reply(input.thread, input.text, false)),
      ),
      vscode.commands.registerCommand(
        "crit.replyResolve",
        (input: vscode.CommentReply): Promise<unknown> =>
          registry.withWorkspace(input.thread.uri, (ws) => ws.comments.reply(input.thread, input.text, true)),
      ),
      onComment("crit.editComment", (comment) => showComment(comment, vscode.CommentMode.Editing)),
      onComment("crit.cancelEditComment", (comment) => showComment(comment, vscode.CommentMode.Preview)),
      onComment("crit.saveComment", (comment) =>
        commitEdit(comment, (body) =>
          registry.withWorkspace(comment.parent.uri, (ws) => ws.comments.edit(comment.critId, body)),
        ),
      ),
      onComment("crit.deleteComment", deleteComment),
      vscode.commands.registerCommand("crit.resolve", (thread: vscode.CommentThread) =>
        setThreadResolved(thread, true),
      ),
      vscode.commands.registerCommand("crit.unresolve", (thread: vscode.CommentThread) =>
        setThreadResolved(thread, false),
      ),
      vscode.workspace.onDidOpenTextDocument(reanchor),
      vscode.workspace.onDidChangeTextDocument((event) => reanchorSoon.call(event.document)),
      reanchorSoon,
    ],
  };
}

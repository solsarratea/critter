import * as vscode from "vscode";
import { type CritApi, createApi } from "./api";
import { registerCommands } from "./commands";
import { BASE_SCHEME, BaseContentProvider } from "./editor/baseDiff";
import { STORY_SCHEME } from "./editor/storyDocument";
import { Surfaces } from "./editor/surfaces";
import { AgentTerminals } from "./editor/terminal";
import { WorkspaceRegistry } from "./workspace/registry";

export type { CritApi } from "./api";

export function activate(context: vscode.ExtensionContext): CritApi {
  const output = vscode.window.createOutputChannel("Crit");
  const controller = vscode.comments.createCommentController("crit", "Crit");
  const agentTerminals = new AgentTerminals();
  const registry = new WorkspaceRegistry(output, controller, context.workspaceState);
  const surfaces = new Surfaces((folder) => registry.get(folder)?.story.render());

  registry.onDidCreate((ws) => {
    const changed = (): void => {
      const active = registry.active();
      if (active === undefined || active === ws) surfaces.render(active);
      surfaces.storyDocuments.refresh(ws.folder);
    };
    ws.onDidChangeState(changed);
    ws.story.onDidChange(changed);
    ws.onDidChangeChanges(changed);
    ws.onDidAuthorStory(() => void surfaces.showStoryPreview(ws));
  });

  controller.commentingRangeProvider = {
    provideCommentingRanges(document: vscode.TextDocument): vscode.Range[] {
      if (document.uri.scheme !== "file" || !vscode.workspace.isTrusted) return [];
      if (vscode.workspace.getWorkspaceFolder(document.uri) === undefined) return [];
      return [new vscode.Range(0, 0, Math.max(0, document.lineCount - 1), 0)];
    },
  };

  context.subscriptions.push(
    output,
    controller,
    agentTerminals,
    surfaces,
    registry,
    vscode.workspace.registerTextDocumentContentProvider(
      BASE_SCHEME,
      new BaseContentProvider((t) => output.appendLine(t)),
    ),
    vscode.workspace.registerTextDocumentContentProvider(STORY_SCHEME, surfaces.storyDocuments),
  );

  const actions = registerCommands(context, { output, registry, surfaces, agentTerminals });
  return createApi(registry, surfaces, actions);
}

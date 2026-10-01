import * as vscode from "vscode";
import { type CritApi, createApi } from "./api";
import { registerCommands } from "./commands";
import { BASE_SCHEME, BaseContentProvider } from "./editor/baseDiff";
import { AgentTerminals } from "./editor/terminal";
import { EditorUI } from "./editor/ui/editorUi";
import { STORY_SCHEME } from "./editor/ui/storyDocument";
import { WorkspaceRegistry } from "./workspace/registry";

export type { CritApi } from "./api";

export function activate(context: vscode.ExtensionContext): CritApi {
  const output = vscode.window.createOutputChannel("Critter");
  const controller = vscode.comments.createCommentController("crit", "Critter");
  const agentTerminals = new AgentTerminals();
  const registry = new WorkspaceRegistry(output, controller, context.workspaceState);
  const ui = new EditorUI((folder) => registry.get(folder)?.story.render());

  registry.onDidCreate((ws) => {
    const changed = (): void => {
      const active = registry.active();
      if (active === undefined || active === ws) ui.render(active);
      ui.storyDocuments.refresh(ws.folder);
    };
    ws.onDidChangeState(changed);
    ws.story.onDidChange(changed);
    ws.onDidChangeChanges(changed);
    ws.onDidAuthorStory(() => void ui.showStoryPreview(ws));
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
    ui,
    registry,
    vscode.workspace.registerTextDocumentContentProvider(
      BASE_SCHEME,
      new BaseContentProvider((t) => output.appendLine(t)),
    ),
    vscode.workspace.registerTextDocumentContentProvider(STORY_SCHEME, ui.storyDocuments),
  );

  const actions = registerCommands(context, { output, registry, ui, agentTerminals });
  return createApi(registry, ui, actions);
}

import * as vscode from "vscode";
import { type CritApi, createApi } from "./api";
import { registerCommands } from "./commands";
import { background } from "./crit/background";
import { errorMessage } from "./crit/errors";
import { BASE_SCHEME, BaseContentProvider } from "./editor/changes/baseDiff";
import { EditorUI } from "./editor/editorUi";
import { STORY_SCHEME } from "./editor/story/storyDocument";
import { chapterLink, parseChapterLink } from "./editor/story/storyLinks";
import { StoryNoteThreads } from "./editor/story/storyNoteThreads";
import { AgentTerminals } from "./editor/terminal";
import { WorkspaceRegistry } from "./workspace/registry";

export type { CritApi } from "./api";

export function activate(context: vscode.ExtensionContext): CritApi {
  const output = vscode.window.createOutputChannel("Critter");
  const controller = vscode.comments.createCommentController("crit", "Critter");
  const agentTerminals = new AgentTerminals();
  const registry = new WorkspaceRegistry(output, controller, context.workspaceState, (folder, chapterId) =>
    chapterLink(vscode.env.uriScheme, context.extension.id, { folder: folder.toString(), chapterId }),
  );
  const ui = new EditorUI((folder) => registry.get(folder)?.story.render());
  const storyNotes = new StoryNoteThreads();
  const notify = (text: string): void => {
    output.appendLine(text);
    void vscode.window.showErrorMessage(text);
  };

  registry.onDidCreate((ws) => {
    const changed = (): void => {
      const active = registry.active();
      if (active === undefined || active === ws) ui.render(active);
      ui.storyDocuments.refresh(ws.folder);
    };
    ws.onDidChangeState(changed);
    ws.story.onDidChange(changed);
    ws.story.onDidChange((resolved) => storyNotes.update(ws.folder, resolved));
    ws.onDidChangeChanges(changed);
    ws.onDidAuthorStory(() => background(ui.showStoryPreview(ws), notify, "Critter: cannot open the story preview"));
  });

  controller.commentingRangeProvider = {
    provideCommentingRanges(document: vscode.TextDocument): vscode.Range[] {
      if (document.uri.scheme !== "file" || !vscode.workspace.isTrusted) return [];
      if (vscode.workspace.getWorkspaceFolder(document.uri) === undefined) return [];
      return [new vscode.Range(0, 0, Math.max(0, document.lineCount - 1), 0)];
    },
  };

  storyNotes.setShown(ui.storyTree.visible);
  context.subscriptions.push(
    output,
    controller,
    agentTerminals,
    ui,
    registry,
    storyNotes,
    ui.storyTree.onDidChangeVisibility((visible) => storyNotes.setShown(visible)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("crit.storyNotes")) {
        for (const ws of registry.all()) storyNotes.update(ws.folder, ws.story.resolved);
      }
      if (e.affectsConfiguration("crit.reviewScope") || e.affectsConfiguration("crit.baseBranch")) {
        for (const ws of registry.all()) background(ws.refreshBase(), notify, "Critter: cannot move the diff base");
      }
    }),
    vscode.workspace.registerTextDocumentContentProvider(
      BASE_SCHEME,
      new BaseContentProvider((t) => output.appendLine(t)),
    ),
    vscode.workspace.registerTextDocumentContentProvider(STORY_SCHEME, ui.storyDocuments),
    vscode.window.registerUriHandler({
      handleUri: async (uri: vscode.Uri): Promise<void> => {
        const link = parseChapterLink(uri.path, uri.query);
        if (link === undefined || registry.active()?.folder.uri.toString() !== link.folder) return;
        try {
          await vscode.commands.executeCommand("crit.story.focus");
          await ui.storyTree.revealChapter(link.chapterId, true);
        } catch (error: unknown) {
          notify(`Critter: cannot open the chapter link: ${errorMessage(error)}`);
        }
      },
    }),
  );

  const actions = registerCommands(context, { output, registry, ui, agentTerminals, storyNotes });
  return createApi(registry, ui, actions);
}

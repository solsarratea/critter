import type * as vscode from "vscode";
import type { EditorUI } from "../editor/editorUi";
import type { StoryNoteThreads } from "../editor/story/storyNoteThreads";
import type { AgentTerminals } from "../editor/terminal";
import type { WorkspaceRegistry } from "../workspace/registry";

export interface CommandDeps {
  readonly output: vscode.OutputChannel;
  readonly registry: WorkspaceRegistry;
  readonly ui: EditorUI;
  readonly agentTerminals: AgentTerminals;
  readonly storyNotes: StoryNoteThreads;
}

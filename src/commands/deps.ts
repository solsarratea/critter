import type * as vscode from "vscode";
import type { AgentTerminals } from "../editor/terminal";
import type { EditorUI } from "../editor/ui/editorUi";
import type { WorkspaceRegistry } from "../workspace/registry";

export interface CommandDeps {
  readonly output: vscode.OutputChannel;
  readonly registry: WorkspaceRegistry;
  readonly ui: EditorUI;
  readonly agentTerminals: AgentTerminals;
}

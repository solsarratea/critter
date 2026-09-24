import type * as vscode from "vscode";
import type { Surfaces } from "../editor/surfaces";
import type { AgentTerminals } from "../editor/terminal";
import type { WorkspaceRegistry } from "../workspace/registry";

export interface CommandDeps {
  readonly output: vscode.OutputChannel;
  readonly registry: WorkspaceRegistry;
  readonly surfaces: Surfaces;
  readonly agentTerminals: AgentTerminals;
}

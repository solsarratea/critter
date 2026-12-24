import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as vscode from "vscode";
import type { CritApi } from "../../src/api";
import { critOnPath, extensionId, prepareStoryWorkspace, runCrit, waitFor } from "../helpers/main";

export type { CritApi };

export function workspace(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder);
  return folder.uri.fsPath;
}

export const crit = (...args: string[]): Promise<string> => runCrit(workspace(), args);

export const api = (): CritApi => vscode.extensions.getExtension(extensionId())?.exports as CritApi;

export const git = (...args: string[]): string =>
  execFileSync("git", ["-c", "user.email=r@example.com", "-c", "user.name=Reviewer", ...args], {
    cwd: workspace(),
    encoding: "utf8",
  });

export const agentTerminals = (): vscode.Terminal[] => vscode.window.terminals.filter((t) => t.name === "crit agent");

export const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration("crit");

export async function clearComments(): Promise<void> {
  await crit("comment", "--clear");
  await waitFor(() => api().threads().length === 0, 3000, "threads cleared");
}

export function waitForStory(title: string): Promise<void> {
  return waitFor(() => api().resolvedStory()?.story.prologue.title === title, 8000, `story "${title}" resolved`);
}

export function storyFixture(name: string, title: string): void {
  let scratch: string | undefined;
  suiteSetup(async function () {
    if (!critOnPath()) this.skip();
    this.timeout(30_000);
    scratch = await prepareStoryWorkspace(workspace(), name, title);
    await vscode.commands.executeCommand("crit.loadComments");
    await waitForStory(title);
  });
  suiteTeardown(async () => {
    if (!scratch) return;
    try {
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
      await crit("stop").catch(() => "");
      await clearComments();
      await waitFor(() => api().storySnapshot().length === 0, 5000, "story tree emptied");
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
}

type Listed = {
  id: string;
  body: string;
  anchor?: string;
  resolved?: boolean;
  resolved_round?: number;
  replies?: Array<{ id: string; body: string }>;
};

export async function listedAll(): Promise<Listed[]> {
  return JSON.parse(await crit("comments", "--json", "--all"));
}

export async function createThread(location: string, body: string): Promise<string> {
  await crit("comment", "--author", "Reviewer", location, body);
  await waitFor(() => api().threads().length === 1, 3000, "thread");
  const thread = api().threads()[0];
  assert.ok(thread);
  return thread.id;
}

export function waitForStoryPreview(): Promise<void> {
  return waitFor(
    () => vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label.includes("story.md"))),
    5000,
    "a story preview tab",
  );
}

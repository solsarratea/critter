import * as vscode from "vscode";
import { nodeExec } from "../crit/cli";
import { diffHunks } from "../crit/gitRepo";
import { HunkIndex } from "../crit/hunkIndex";
import type { ReviewFile } from "../crit/reviewFile";
import { parseStory } from "../crit/story";
import { gitPath } from "../editor/baseDiff";
import {
  breadcrumb,
  type MementoLike,
  ReadMarks,
  step,
  storyFingerprint,
  type WalkStop,
  walkOrder,
} from "../editor/storyWalk";
import { storyMarkdown } from "../editor/ui/storyMarkdown";
import type { ResolvedChapter, ResolvedHunk, ResolvedStory, ResolvedSupport } from "../editor/ui/storyTreeModel";

export type WalkOutcome =
  | { readonly kind: "ok"; readonly stop: WalkStop; readonly breadcrumb: string; readonly chapterRead: boolean }
  | { readonly kind: "no-story" }
  | { readonly kind: "end" };

type Resolution =
  | ({ readonly kind: "ok" } & ResolvedStory)
  | { readonly kind: "no-story" }
  | { readonly kind: "failed"; readonly message: string };

/** What the editor ui may do with a story; loading and disposal stay with the workspace. */
export type StoryView = Pick<
  StorySession,
  "resolved" | "onDidChange" | "readChapters" | "render" | "walk" | "setChapterRead"
>;

export class StorySession implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<ResolvedStory | undefined>();
  readonly onDidChange = this.emitter.event;
  private current: ResolvedStory | undefined;
  private order: readonly WalkStop[] = [];
  private key = "";
  private walkIndex = -1;
  private marks: ReadMarks | undefined;

  constructor(
    private readonly folder: vscode.WorkspaceFolder,
    private readonly memento: MementoLike,
    private readonly log: (text: string) => void,
  ) {}

  get resolved(): ResolvedStory | undefined {
    return this.current;
  }

  currentStop(): WalkStop | undefined {
    return this.walkIndex < 0 ? undefined : this.order[this.walkIndex];
  }

  readChapters(): ReadonlySet<string> {
    return this.marks?.all() ?? new Set();
  }

  render(): string | undefined {
    if (this.current === undefined) return undefined;
    const stop = this.currentStop();
    return storyMarkdown(this.current, {
      readChapters: this.readChapters(),
      ...(stop === undefined ? {} : { current: stop }),
      linkFor: (hunk) => `${vscode.Uri.joinPath(this.folder.uri, hunk.filePath).toString()}#L${hunk.newStart}`,
    });
  }

  async walk(direction: 1 | -1): Promise<WalkOutcome> {
    if (this.current === undefined) return { kind: "no-story" };
    const next = step(this.order, this.walkIndex, direction);
    if (next === this.walkIndex || next < 0) return { kind: "end" };
    this.walkIndex = next;
    const stop = this.order[next];
    if (stop === undefined) return { kind: "end" };
    if (stop.hunkIndex === stop.hunkCount - 1 && this.marks !== undefined && !this.marks.has(stop.chapterId)) {
      await this.marks.set(stop.chapterId, true);
    }
    this.emitter.fire(this.current);
    return { kind: "ok", stop, breadcrumb: breadcrumb(stop), chapterRead: this.marks?.has(stop.chapterId) ?? false };
  }

  async setChapterRead(chapterId: string, read: boolean): Promise<void> {
    if (this.marks === undefined) return;
    await this.marks.set(chapterId, read);
    this.emitter.fire(this.current);
  }

  async refresh(
    review: ReviewFile | undefined,
    reviewFile: string | undefined,
    fallbackBase: string | undefined,
  ): Promise<void> {
    const key = review?.story === undefined ? "" : JSON.stringify([review.story, review.baseRef, fallbackBase]);
    if (key === this.key) return;
    this.key = key;
    const outcome =
      review === undefined || review.story === undefined ? undefined : await this.resolve(review, fallbackBase);
    if (key !== this.key) return;
    this.current = outcome?.kind === "ok" ? outcome : undefined;
    this.order = this.current === undefined ? [] : walkOrder(this.current);
    this.walkIndex = -1;
    this.marks =
      this.current === undefined || reviewFile === undefined
        ? undefined
        : new ReadMarks(this.memento, reviewFile, storyFingerprint(this.current));
    if (outcome?.kind === "failed") this.log(`crit story: ${outcome.message}`);
    this.emitter.fire(this.current);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  private async resolve(review: ReviewFile, fallbackBase: string | undefined): Promise<Resolution> {
    if (review.story === undefined) return { kind: "no-story" };
    const parsed = parseStory(review.story);
    if (!parsed.ok) return { kind: "failed", message: parsed.reason };
    const story = parsed.value;
    const base = story.baseSha ?? review.baseRef ?? fallbackBase;
    if (base === undefined) return { kind: "failed", message: "no base commit to diff against" };
    const hunks = await diffHunks({
      exec: nodeExec,
      gitPath: gitPath(),
      cwd: this.folder.uri.fsPath,
      base,
      ...(story.headSha === undefined ? {} : { head: story.headSha }),
    });
    if (hunks === undefined) return { kind: "failed", message: `git diff against ${base} failed` };
    const index = new HunkIndex(hunks);
    let placed = 0;
    let stale = 0;
    const resolveRef = (ref: { filePath: string; oldStart: number }): ResolvedHunk => {
      const hunk = index.resolve(ref.filePath, ref.oldStart);
      if (hunk === undefined) {
        stale++;
        return { filePath: ref.filePath, oldStart: ref.oldStart };
      }
      placed++;
      return {
        filePath: ref.filePath,
        oldStart: ref.oldStart,
        newStart: hunk.newStart,
        newLength: hunk.newLength,
        status: hunk.status,
      };
    };
    const chapters = story.chapters.map(
      (chapter): ResolvedChapter => ({
        id: chapter.id,
        title: chapter.title,
        summary: chapter.summary,
        ...(chapter.diagram === undefined ? {} : { diagram: chapter.diagram }),
        hunks: chapter.hunkRefs.map(resolveRef),
      }),
    );
    const support = story.support.map(
      (group): ResolvedSupport => ({ reason: group.reason, hunks: group.hunkRefs.map(resolveRef) }),
    );
    return { kind: "ok", story, chapters, support, placed, stale };
  }
}

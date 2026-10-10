import * as vscode from "vscode";
import { nodeExec } from "../crit/cli";
import { diffHunks, headSha } from "../crit/gitRepo";
import { type Hunk, HunkIndex } from "../crit/hunkIndex";
import type { ReviewFile } from "../crit/reviewFile";
import { parseStory } from "../crit/story";
import { gitPath } from "../editor/changes/baseDiff";
import type { ResolvedChapter, ResolvedHunk, ResolvedStory, ResolvedSupport } from "../editor/story/resolvedStory";
import { storyMarkdown } from "../editor/story/storyMarkdown";
import type { MementoLike } from "../editor/story/storyMemento";
import { describeFreshness, StoryOrigin } from "../editor/story/storyOrigin";
import {
  breadcrumb,
  chapterStep,
  type HunkKey,
  indexOfHunk,
  ReadMarks,
  step,
  storyFingerprint,
  type WalkDirection,
  WalkPosition,
  type WalkStop,
  walkOrder,
} from "../editor/story/storyWalk";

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
  | "resolved"
  | "onDidChange"
  | "readChapters"
  | "render"
  | "currentStop"
  | "walk"
  | "walkFrom"
  | "locate"
  | "setChapterRead"
>;

export type WalkBy = "hunk" | "chapter";

const AUTO_REPAIRED = "auto-repaired";

export class StorySession implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<ResolvedStory | undefined>();
  readonly onDidChange = this.emitter.event;
  private current: ResolvedStory | undefined;
  private order: readonly WalkStop[] = [];
  private key = "";
  private walkIndex = -1;
  private marks: ReadMarks | undefined;
  private position: WalkPosition | undefined;

  constructor(
    private readonly folder: vscode.WorkspaceFolder,
    private readonly memento: MementoLike,
    private readonly log: (text: string) => void,
    private readonly chapterLink: (chapterId: string) => string,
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
      chapterLink: this.chapterLink,
      linkFor: (hunk) => `${vscode.Uri.joinPath(this.folder.uri, hunk.filePath).toString()}#L${hunk.newStart}`,
    });
  }

  async walk(direction: WalkDirection, by: WalkBy = "hunk"): Promise<WalkOutcome> {
    if (this.current === undefined) return { kind: "no-story" };
    const next =
      by === "chapter"
        ? chapterStep(this.order, this.walkIndex, direction)
        : step(this.order, this.walkIndex, direction);
    if (next === this.walkIndex || next < 0) return { kind: "end" };
    return this.moveTo(next);
  }

  async walkFrom(from: HunkKey, direction: WalkDirection, by: WalkBy = "hunk"): Promise<WalkOutcome> {
    await this.locate(from);
    return this.walk(direction, by);
  }

  /** Makes `from` the current stop without counting it as read. */
  async locate(from: HunkKey): Promise<void> {
    const index = indexOfHunk(this.order, from);
    if (index < 0 || index === this.walkIndex) return;
    this.walkIndex = index;
    await this.position?.set(this.order[index]);
    this.emitter.fire(this.current);
  }

  private async moveTo(index: number): Promise<WalkOutcome> {
    this.walkIndex = index;
    const stop = this.order[index];
    if (stop === undefined || this.current === undefined) return { kind: "end" };
    await this.position?.set(stop);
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
    const current = outcome?.kind === "ok" ? await this.withFreshness(outcome, reviewFile) : undefined;
    if (key !== this.key) return;
    this.current = current;
    this.order = this.current === undefined ? [] : walkOrder(this.current);
    const keyed = this.current !== undefined && reviewFile !== undefined;
    const fingerprint = this.current === undefined ? "" : storyFingerprint(this.current);
    this.marks = keyed && reviewFile !== undefined ? new ReadMarks(this.memento, reviewFile, fingerprint) : undefined;
    this.position =
      keyed && reviewFile !== undefined ? new WalkPosition(this.memento, reviewFile, fingerprint) : undefined;
    const stored = this.position?.get();
    this.walkIndex = stored === undefined ? -1 : indexOfHunk(this.order, stored);
    if (outcome?.kind === "failed") this.log(`crit story: ${outcome.message}`);
    this.emitter.fire(this.current);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  private async withFreshness(resolved: ResolvedStory, reviewFile: string | undefined): Promise<ResolvedStory> {
    if (reviewFile === undefined) return resolved;
    const origin = new StoryOrigin(this.memento, reviewFile, storyFingerprint(resolved));
    const record = origin.get() ?? (await origin.noteSeen(await headSha(nodeExec, gitPath(), this.folder.uri.fsPath)));
    const writtenHead = resolved.story.headSha ?? record.head;
    return {
      ...resolved,
      freshness: describeFreshness(resolved, record),
      ...(writtenHead === undefined ? {} : { writtenHead }),
    };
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
    const seen = new Set<Hunk>();
    const resolveRef = (ref: { filePath: string; oldStart: number }): ResolvedHunk => {
      const hunk = index.resolve(ref.filePath, ref.oldStart);
      if (hunk !== undefined) seen.add(hunk);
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
    const authored = story.support.filter((group) => group.reason !== AUTO_REPAIRED);
    const support = authored.map(
      (group): ResolvedSupport => ({ reason: group.reason, hunks: group.hunkRefs.map(resolveRef) }),
    );
    for (const group of story.support.filter((g) => g.reason === AUTO_REPAIRED)) {
      const real = group.hunkRefs.filter((ref) => {
        const hunk = index.resolve(ref.filePath, ref.oldStart);
        return hunk !== undefined && !seen.has(hunk);
      });
      if (real.length > 0) support.push({ reason: group.reason, hunks: real.map(resolveRef) });
    }
    return { kind: "ok", story, chapters, support, placed, stale, unplaced: Math.max(0, hunks.length - seen.size) };
  }
}

import * as fs from "node:fs";
import * as path from "node:path";
import { diffReviews, type ReviewDiff } from "./reviewDiff";
import { parseReview, type ReviewFile } from "./reviewFile";

export interface ReviewChange {
  readonly review: ReviewFile | undefined;
  readonly diff: ReviewDiff;
}

export interface ReviewStoreOptions {
  readonly debounceMs: number;
  readonly pollMs: number;
}

const DEFAULTS: ReviewStoreOptions = { debounceMs: 300, pollMs: 1000 };

// fs.watch is the fast path; the stat poll covers a folder that does not exist yet.
export class ReviewStore {
  private readonly listeners = new Set<(change: ReviewChange) => void>();
  private readonly errorListeners = new Set<(error: Error) => void>();
  private readonly options: ReviewStoreOptions;
  private current: ReviewFile | undefined;
  private signature = "";
  private failedSignature = "";
  private reportedSignature = "";
  private watcher: fs.FSWatcher | undefined;
  private poll: NodeJS.Timeout | undefined;
  private debounce: NodeJS.Timeout | undefined;
  private refreshing: Promise<void> | undefined;
  private stopped = false;

  constructor(
    readonly reviewFile: string,
    options: Partial<ReviewStoreOptions> = {},
  ) {
    this.options = { ...DEFAULTS, ...options };
  }

  get review(): ReviewFile | undefined {
    return this.current;
  }

  onDidChange(listener: (change: ReviewChange) => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  onError(listener: (error: Error) => void): { dispose(): void } {
    this.errorListeners.add(listener);
    return { dispose: () => this.errorListeners.delete(listener) };
  }

  async start(): Promise<void> {
    await this.refresh();
    if (this.stopped) return;
    this.ensureWatcher();
    this.poll = setInterval(() => {
      this.ensureWatcher();
      void this.refreshIfChanged();
    }, this.options.pollMs);
  }

  refresh(): Promise<void> {
    this.refreshing ??= this.load().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  dispose(): void {
    this.stopped = true;
    if (this.poll) clearInterval(this.poll);
    if (this.debounce) clearTimeout(this.debounce);
    this.watcher?.close();
    this.listeners.clear();
    this.errorListeners.clear();
  }

  private ensureWatcher(): void {
    if (this.watcher || this.stopped) return;
    const dir = path.dirname(this.reviewFile);
    if (!fs.existsSync(dir)) return;
    try {
      this.watcher = fs.watch(dir, () => this.scheduleRefresh());
      this.watcher.on("error", () => {
        this.watcher?.close();
        this.watcher = undefined;
      });
    } catch {
      this.watcher = undefined;
    }
  }

  private scheduleRefresh(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.refresh(), this.options.debounceMs);
  }

  private async refreshIfChanged(): Promise<void> {
    if (this.stat() !== this.signature) await this.refresh();
  }

  private stat(): string {
    try {
      const s = fs.statSync(this.reviewFile);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "";
    }
  }

  private async load(): Promise<void> {
    const signature = this.stat();
    let text: string | undefined;
    try {
      text = await fs.promises.readFile(this.reviewFile, "utf8");
    } catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        text = undefined;
      } else {
        this.emitError(error instanceof Error ? error : new Error(String(error)));
        return;
      }
    }
    if (this.stopped) return;
    let next: ReviewFile | undefined;
    if (text !== undefined) {
      const parsed = parseReview(text);
      if (!parsed.ok) {
        // Half-written (crit writes in two steps): the next event brings the rest. The same
        // bytes failing twice is a corrupt file, reported once until the file changes.
        if (signature !== "" && signature === this.failedSignature && signature !== this.reportedSignature) {
          this.reportedSignature = signature;
          this.emitError(new Error(parsed.reason));
        }
        this.failedSignature = signature;
        return;
      }
      this.failedSignature = "";
      next = parsed.value;
    }
    this.signature = signature;
    const diff = diffReviews(this.current, next);
    const metaChanged = metaKey(this.current) !== metaKey(next);
    this.current = next;
    if (diff.added.length + diff.updated.length + diff.removed.length === 0 && !metaChanged) return;
    for (const listener of this.listeners) listener({ review: next, diff });
  }

  private emitError(error: Error): void {
    for (const listener of this.errorListeners) listener(error);
  }
}

function metaKey(review: ReviewFile | undefined): string {
  return review === undefined ? "" : JSON.stringify([review.reviewRound, review.baseRef, review.story]);
}

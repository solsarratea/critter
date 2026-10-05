import { isRecord } from "../../crit/record";
import type { ResolvedStory, StoryFreshness } from "./resolvedStory";
import { type MementoLike, StoryMemento } from "./storyMemento";

export interface StoryOriginRecord {
  readonly seenAt: string;
  readonly head?: string;
}

export class StoryOrigin {
  private readonly store: StoryMemento<StoryOriginRecord>;

  constructor(memento: MementoLike, reviewKey: string, fingerprint: string) {
    this.store = new StoryMemento(memento, "origin", reviewKey, fingerprint, parseOrigin);
  }

  get(): StoryOriginRecord | undefined {
    return this.store.get();
  }

  async noteSeen(head: string | undefined, now: Date = new Date()): Promise<StoryOriginRecord> {
    const existing = this.get();
    if (existing !== undefined) return existing;
    const record: StoryOriginRecord = { seenAt: now.toISOString(), ...(head === undefined ? {} : { head }) };
    await this.store.set(record);
    return record;
  }
}

function parseOrigin(stored: unknown): StoryOriginRecord | undefined {
  if (!isRecord(stored)) return undefined;
  const { seenAt, head } = stored;
  if (typeof seenAt !== "string") return undefined;
  return typeof head === "string" && head !== "" ? { seenAt, head } : { seenAt };
}

export function describeFreshness(resolved: ResolvedStory, origin: StoryOriginRecord | undefined): StoryFreshness {
  const { story } = resolved;
  const when = story.generatedAt ?? origin?.seenAt;
  const at = story.headSha ?? story.baseSha ?? origin?.head;
  const written =
    when === undefined
      ? "Written at an unknown time"
      : `Written ${formatWhen(when)}${at === undefined ? "" : ` at ${at.slice(0, 7)}`}`;
  const problems: string[] = [];
  if (resolved.stale > 0) problems.push(`${resolved.stale} ${plural(resolved.stale, "hunk")} no longer match`);
  if (resolved.unplaced > 0)
    problems.push(`${resolved.unplaced} new ${plural(resolved.unplaced, "hunk")} not in the story`);
  return problems.length === 0 ? { written } : { written, outdated: problems.join(", ") };
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function plural(n: number, noun: string): string {
  return n === 1 ? noun : `${noun}s`;
}

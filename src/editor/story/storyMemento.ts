export interface MementoLike {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

/** One value kept per review and story; a regenerated story (new fingerprint) starts without it. */
export class StoryMemento<T> {
  private readonly key: string;

  constructor(
    private readonly memento: MementoLike,
    kind: string,
    reviewKey: string,
    fingerprint: string,
    private readonly parse: (stored: unknown) => T | undefined,
  ) {
    this.key = `crit.story.${kind}:${reviewKey}:${fingerprint}`;
  }

  get(): T | undefined {
    return this.parse(this.memento.get<unknown>(this.key));
  }

  set(value: T | undefined): Thenable<void> {
    return this.memento.update(this.key, value);
  }
}

export interface KeyedDebounce<T> {
  call(value: T): void;
  dispose(): void;
}

/** Runs `fn` once per key after `ms` of quiet; a new call for the same key restarts its timer. */
export function debounceByKey<T>(key: (value: T) => string, ms: number, fn: (value: T) => void): KeyedDebounce<T> {
  const timers = new Map<string, NodeJS.Timeout>();
  return {
    call(value) {
      const k = key(value);
      const timer = timers.get(k);
      if (timer !== undefined) clearTimeout(timer);
      timers.set(
        k,
        setTimeout(() => {
          timers.delete(k);
          fn(value);
        }, ms),
      );
    },
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}

export type WalkDirection = 1 | -1;

export class Walk<Stop> {
  constructor(
    readonly stops: readonly Stop[],
    private readonly groupOf: (stop: Stop) => number,
  ) {}

  step(current: number, direction: WalkDirection): number {
    const last = this.stops.length - 1;
    if (current < 0) return direction === 1 ? Math.min(0, last) : last;
    const next = current + direction;
    return next <= last ? next : -1;
  }

  groupStep(current: number, direction: WalkDirection): number {
    if (current < 0) return direction === 1 ? this.step(-1, 1) : this.firstOfGroup(this.stops.length - 1);
    const group = this.groupAt(current);
    if (group === undefined) return -1;
    const target = this.stops.findIndex((stop) => this.groupOf(stop) === group + direction);
    if (target >= 0 || direction === 1) return target;
    const first = this.firstOfGroup(current);
    return first === current ? -1 : first;
  }

  stepFrom(side: (stop: Stop) => number, direction: WalkDirection): number {
    const at = this.stops.findIndex((stop) => side(stop) === 0);
    if (at >= 0) return this.step(at, direction);
    if (direction === 1) return this.stops.findIndex((stop) => side(stop) > 0);
    for (let i = this.stops.length - 1; i >= 0; i--) {
      const stop = this.stops[i];
      if (stop !== undefined && side(stop) < 0) return i;
    }
    return -1;
  }

  private groupAt(index: number): number | undefined {
    const stop = this.stops[index];
    return stop === undefined ? undefined : this.groupOf(stop);
  }

  private firstOfGroup(index: number): number {
    const group = this.groupAt(index);
    return this.stops.findIndex((stop) => this.groupOf(stop) === group);
  }
}

/**
 * shelf of effect objects. a shot takes what it needs and puts it back when the
 * effect ends, so firing allocates no gpu buffers, and the shader programs stay
 * alive between shots instead of compiling again on the next one.
 */
export class EffectPool<T> {
  private readonly made: T[] = [];
  private readonly idle: T[] = [];

  constructor(private readonly create: () => T, private readonly destroy: (item: T) => void) {}

  take(): T {
    const shelved = this.idle.pop();
    if (shelved !== undefined) return shelved;
    const item = this.create();
    this.made.push(item);
    return item;
  }

  give(item: T): void {
    this.idle.push(item);
  }

  /** how many were ever built, idle or in use */
  get size(): number {
    return this.made.length;
  }

  dispose(): void {
    this.made.forEach(this.destroy);
    this.made.length = 0;
    this.idle.length = 0;
  }
}

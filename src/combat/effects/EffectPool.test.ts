import { describe, expect, it, vi } from 'vitest';
import { EffectPool } from './EffectPool';

describe('EffectPool', () => {
  it('builds on demand and hands the same object back when shelved', () => {
    let built = 0;
    const pool = new EffectPool(
      () => ({ id: built += 1 }),
      () => {},
    );
    const first = pool.take();
    const second = pool.take();
    expect(built).toBe(2); // two live effects, two constructions
    expect(first).not.toBe(second);
    pool.give(first);
    expect(pool.take()).toBe(first); // the shelved one is reused, LIFO not required
    expect(built).toBe(2); // no third construction
  });

  it('reuses the most recently shelved item first', () => {
    let built = 0;
    const pool = new EffectPool(() => ({ n: built += 1 }), () => {});
    const a = pool.take();
    const b = pool.take();
    const c = pool.take();
    pool.give(a);
    pool.give(b);
    pool.give(c);
    expect(pool.take()).toBe(c); // stack order: last shelved comes back first
    expect(pool.take()).toBe(b);
    expect(pool.take()).toBe(a);
    expect(pool.take()).toBeDefined(); // and then builds again
    expect(built).toBe(4);
  });

  it('counts everything it ever built, idle or in use', () => {
    const pool = new EffectPool<Record<string, never>>(() => ({}), () => {});
    expect(pool.size).toBe(0);
    for (let i = 0; i < 5; i += 1) pool.take();
    expect(pool.size).toBe(5);
    // giving back does not shrink the count, the objects stay on the shelf
    for (let i = 0; i < 5; i += 1) pool.give({});
    expect(pool.size).toBe(5);
  });

  it('destroys every made effect on dispose and starts from zero after', () => {
    const destroy = vi.fn();
    let built = 0;
    const pool = new EffectPool(() => ({ n: built += 1 }), destroy);
    pool.take();
    const live = pool.take();
    pool.give(live); // idle at dispose time
    pool.dispose();
    expect(destroy).toHaveBeenCalledTimes(2); // in use and shelved both go
    expect(pool.size).toBe(0);
    // the pool keeps working: a fresh take builds a fresh effect
    const fresh = pool.take();
    expect(fresh).not.toBe(live);
    expect(built).toBe(3);
  });

  it('works with any type, including classes', () => {
    class Spark {
      readonly born = Date.now();
      lit = false;
    }
    const pool = new EffectPool<Spark>(() => new Spark(), (spark) => { spark.lit = false; });
    const spark = pool.take();
    spark.lit = true;
    pool.give(spark);
    expect(pool.take()).toBe(spark);
  });
});

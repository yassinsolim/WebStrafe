import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlayerCosmetics } from '../cosmetics';
import { CosmeticsPublisher } from '../cosmeticsPublisher';

const pick = (seed: number): PlayerCosmetics => ({ knife: { id: 'butterfly', finish: 'fade', wear: 0.02, seed } });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('a clock corrected backwards does not hold cosmetics back for the length of the step', () => {
  vi.setSystemTime(10_000_000);
  const sent: Array<PlayerCosmetics | null> = [];
  const publisher = new CosmeticsPublisher((c) => sent.push(c), { debounceMs: 400, minIntervalMs: 1000 });
  publisher.joined();

  vi.setSystemTime(10_000_000 - 3_600_000);
  publisher.set(pick(1));
  vi.advanceTimersByTime(999);
  expect(sent).toHaveLength(0);
  vi.advanceTimersByTime(1);
  expect(sent).toEqual([pick(1)]);
  publisher.dispose();
});

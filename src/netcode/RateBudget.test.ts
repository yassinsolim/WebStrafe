import { describe, it, expect } from 'vitest';
import {
  broadcastRateHz,
  roomEventsPerSecond,
  DEFAULT_BUDGET,
  MAX_ROOM_PLAYERS,
  SUPABASE_FREE_EVENTS_PER_SEC,
} from './RateBudget';

describe('RateBudget', () => {
  it('a solo client sends at the max rate and a full room at the floor', () => {
    expect(broadcastRateHz(1)).toBeCloseTo(DEFAULT_BUDGET.maxHz); // 20 Hz
    expect(broadcastRateHz(6)).toBeCloseTo(DEFAULT_BUDGET.minHz); // 1.8 Hz
  });

  it('the rate falls with the square of the room until the floor catches it', () => {
    const r2 = broadcastRateHz(2); // 64/4 = 16
    const r3 = broadcastRateHz(3); // 64/9 ≈ 7.1
    const r4 = broadcastRateHz(4); // 64/16 = 4
    expect(r2).toBeCloseTo(16);
    expect(r3).toBeCloseTo(64 / 9);
    expect(r4).toBeCloseTo(4);
    expect(r2).toBeGreaterThan(r3);
    expect(r3).toBeGreaterThan(r4);
  });

  it('a floor above the budget holds a crowded room at the floor rate', () => {
    const tight = { budget: 10, maxHz: 20, minHz: 1.8 };
    // 8 players would ask for 10/64 = 0.156 Hz, floored at 1.8
    expect(broadcastRateHz(8, tight)).toBeCloseTo(tight.minHz);
  });

  it('the events per second stay inside the free plan cap for a full room', () => {
    const hz = broadcastRateHz(MAX_ROOM_PLAYERS);
    const total = roomEventsPerSecond(MAX_ROOM_PLAYERS, hz);
    // the floor rate of 1.8 Hz squared costs 64.8/s: just under the cap
    expect(total).toBeLessThan(SUPABASE_FREE_EVENTS_PER_SEC);
    expect(total).toBeGreaterThan(DEFAULT_BUDGET.budget - 2);
  });

  it('fractional and negative peer counts are floored before squaring', () => {
    expect(roomEventsPerSecond(2.9, 10)).toBeCloseTo(40); // 2 * 2 * 10
    expect(broadcastRateHz(0.5)).toBeCloseTo(DEFAULT_BUDGET.maxHz);
  });
});

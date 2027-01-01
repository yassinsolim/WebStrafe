import { describe, it, expect } from 'vitest';
import { FakeAudioContext, asContext, reaches, type FakeGain } from './__tests__/fakeAudioContext';
import { createVoice, tone, noise, partials, click } from './synth';

// a voice on the fake context with a deterministic random
const voice = (t = 1, rand = () => 0.5) => {
  const ctx = new FakeAudioContext();
  return createVoice(ctx, ctx.destination, t, {
    pitch: 1,
    intensity: 0.5,
    variant: 0,
    reverb: null,
    rand,
  }) as unknown as Parameters<typeof tone>[0];
};

const ampOf = (v: ReturnType<typeof voice>, index = 0) => {
  const ctx = v.ctx as unknown as FakeAudioContext;
  const gains = ctx.nodes.filter((n) => n.kind === 'gain') as FakeGain[];
  return gains[index];
};

describe('synth voice layers', () => {
  it('a tone glides to its target and stops just after the decay', () => {
    const v = voice(1);
    tone(v, { freq: 440, to: 220, decay: 0.4, peak: 0.5, type: 'square' });
    const ctx = v.ctx as unknown as FakeAudioContext;
    const osc = ctx.nodes.find((n) => n.kind === 'oscillator') as unknown as {
      type: string;
      frequency: { events: Array<{ type: string; value: number; time: number }> };
      stops: number[];
    };
    expect(osc.type).toBe('square');
    expect(osc.frequency.events[0]).toMatchObject({ type: 'set', value: 440, time: 1 });
    expect(osc.frequency.events.at(-1)).toMatchObject({ type: 'exp', value: 220 });
    expect(osc.stops[0]).toBeCloseTo(1.41); // 1 + 0.4 + the 10 ms tail
    expect(v.end).toBeCloseTo(1.4);
  });

  it('a zero peak layer is skipped entirely, no sources made', () => {
    const v = voice();
    tone(v, { freq: 440, decay: 0.1, peak: 0 });
    noise(v, { decay: 0.1, peak: -1, filters: [] });
    const ctx = v.ctx as unknown as FakeAudioContext;
    expect(ctx.nodes.filter((n) => n.kind === 'oscillator')).toHaveLength(0);
    expect(v.sources).toHaveLength(0);
    expect(v.end).toBe(1);
  });

  it('a delayed layer starts later but the voice end moves with it', () => {
    const v = voice(2);
    tone(v, { freq: 100, decay: 0.3, peak: 0.2, at: 1.5 });
    expect(v.end).toBeCloseTo(3.8); // 2 + 1.5 + 0.3
    const osc = (v.ctx as unknown as FakeAudioContext).nodes.find(
      (n) => n.kind === 'oscillator',
    ) as unknown as { starts: Array<{ when: number }> };
    expect(osc.starts[0].when).toBeCloseTo(3.5);
  });

  it('a noise layer reads a random offset inside the bank and sweeps its filter', () => {
    let calls = 0;
    const v = voice(1, () => {
      calls += 1;
      return 0.25;
    });
    noise(v, {
      decay: 0.2,
      peak: 0.8,
      filters: [{ type: 'lowpass', freq: 2000, to: 200, q: 2 }],
    });
    const ctx = v.ctx as unknown as FakeAudioContext;
    const src = ctx.nodes.find((n) => n.kind === 'bufferSource') as unknown as {
      starts: Array<{ when: number; offset?: number }>;
    };
    expect(src.starts[0].when).toBe(1);
    // rand went into the bank offset
    expect(src.starts[0].offset).toBeGreaterThan(0);
    expect(calls).toBeGreaterThan(0);
  });

  it('partials ring one tone per ratio with the given gains and decays', () => {
    const v = voice(0);
    partials(v, {
      base: 100,
      ratios: [1, 2.76, 5.4],
      gains: [0.5, 0.3, 0.1],
      decays: [1.2, 0.8, 0.3],
    });
    const ctx = v.ctx as unknown as FakeAudioContext;
    const oscs = ctx.nodes.filter((n) => n.kind === 'oscillator') as unknown as Array<{
      frequency: { value: number };
    }>;
    expect(oscs).toHaveLength(3);
    expect(oscs[0].frequency.value).toBeCloseTo(100);
    expect(oscs[1].frequency.value).toBeCloseTo(276);
    expect(oscs[2].frequency.value).toBeCloseTo(540);
  });

  it('a click is a short band-passed noise burst at the given frequency', () => {
    const v = voice(0);
    click(v, { freq: 900, q: 5, peak: 0.6, decay: 0.05 });
    const ctx = v.ctx as unknown as FakeAudioContext;
    const biquad = ctx.nodes.find((n) => n.kind === 'biquad') as unknown as {
      type: string;
      frequency: { value: number };
      Q: { value: number };
    };
    expect(biquad.type).toBe('bandpass');
    expect(biquad.frequency.value).toBe(900);
    expect(biquad.Q.value).toBe(5);
  });
});

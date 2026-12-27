import { describe, expect, it } from 'vitest';
import { AudioEngine } from '../AudioEngine';
import { foleyUrl } from '../Foley';
import { WindRush, windTone } from '../WindRush';
import { FakeAudioContext, asContext, reaches, type FakeBiquad, type FakeBufferSource, type FakeNode } from './fakeAudioContext';

const ups = (speed: number) => speed * 0.0254;

function setup() {
  const fake = new FakeAudioContext();
  const engine = new AudioEngine({
    createContext: () => asContext(fake),
    fetchArrayBuffer: async () => new Uint8Array(6500).buffer,
  });
  return { fake, engine, wind: new WindRush(engine) };
}

const loops = (fake: FakeAudioContext) => fake.of<FakeBufferSource>('bufferSource').filter((source) => source.loop);

describe('windTone', () => {
  it('is silent up to 500 u/s, then gets louder and sharper to 2000 u/s and beyond', () => {
    expect(windTone(ups(250), false).gain).toBe(0);
    expect(windTone(ups(500), false).gain).toBeCloseTo(0, 6);
    const tones = [600, 900, 1300, 1700, 2000, 2400].map((speed) => windTone(ups(speed), false));
    for (let i = 1; i < tones.length; i += 1) {
      expect(tones[i].gain).toBeGreaterThan(tones[i - 1].gain);
      expect(tones[i].highpassHz).toBeGreaterThan(tones[i - 1].highpassHz);
    }
  });

  it('stays bounded at any speed and quieter on the ground', () => {
    expect(windTone(ups(50_000), false)).toEqual(windTone(ups(3000), false));
    expect(windTone(Number.NaN, false).gain).toBe(0);
    expect(windTone(ups(1500), true).gain).toBeLessThan(windTone(ups(1500), false).gain);
  });
});

describe('WindRush', () => {
  it('waits for speed, the unlock and the recording before it starts', async () => {
    const { fake, engine, wind } = setup();
    fake.state = 'suspended';
    wind.update(ups(1500), false);
    expect(loops(fake)).toHaveLength(0);
    await engine.resume();
    await engine.loadSample(foleyUrl('wind_loop'));
    wind.update(ups(250), true);
    expect(loops(fake)).toHaveLength(0);
    wind.update(ups(1500), false);
    expect(loops(fake)).toHaveLength(1);
  });

  it('keeps one looping voice on the effects bus and follows the speed with it', async () => {
    const { fake, engine, wind } = setup();
    await engine.resume();
    await engine.loadSample(foleyUrl('wind_loop'));
    for (const speed of [700, 1200, 0, 1800, 2000]) wind.update(ups(speed), false);
    const [source, ...others] = loops(fake);
    expect(others).toHaveLength(0);
    expect(source.loopEnd - source.loopStart).toBeCloseTo(6);
    expect(source.starts[0].offset).toBe(source.loopStart);
    expect(reaches(source, engine.getBus('effects') as unknown as FakeNode)).toBe(true);
    const highpass = source.outputs[0] as FakeBiquad;
    expect(highpass.type).toBe('highpass');
    expect(highpass.frequency.value).toBeCloseTo(windTone(ups(2000), false).highpassHz);
  });

  it('fades out when the player stops and stops for good on dispose', async () => {
    const { fake, engine, wind } = setup();
    await engine.resume();
    await engine.loadSample(foleyUrl('wind_loop'));
    wind.update(ups(1500), false);
    wind.update(0, true);
    const [source] = loops(fake);
    const level = source.outputs[0].outputs[0] as FakeNode & { gain: { value: number } };
    expect(level.gain.value).toBe(0);
    wind.dispose();
    expect(source.stops).toHaveLength(1);
    expect(level.outputs).toHaveLength(0);
  });
});

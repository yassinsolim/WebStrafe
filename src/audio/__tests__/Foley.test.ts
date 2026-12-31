import { describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../AudioEngine';
import { FOLEY, FoleyPlayer, foleyUrl } from '../Foley';
import { mulberry32 } from '../audioMath';
import { FakeAudioContext, asContext, reaches, type FakeBufferSource, type FakeGain, type FakePanner } from './fakeAudioContext';

function setup() {
  const fake = new FakeAudioContext();
  const engine = new AudioEngine({
    createContext: () => asContext(fake),
    fetchArrayBuffer: async () => new Uint8Array(1000).buffer,
    random: mulberry32(1),
  });
  const foley = new FoleyPlayer(engine, mulberry32(7));
  const decodeAll = () =>
    Promise.all(Object.values(FOLEY).flatMap(({ takes }) => takes.map(([file]) => engine.loadSample(foleyUrl(file)))));
  return { fake, engine, foley, decodeAll };
}

const sourcesFrom = (fake: FakeAudioContext, from: number) =>
  fake.nodes.slice(from).filter((node) => node.kind === 'bufferSource') as FakeBufferSource[];

describe('FoleyPlayer', () => {
  it('is silent and does not throw before audio is unlocked', () => {
    const { fake, foley } = setup();
    fake.state = 'suspended';
    expect(foley.play('footstep')).toBeNull();
    expect(foley.play('brass', { position: [1, 2, 3] })).toBeNull();
    expect(fake.of('bufferSource')).toHaveLength(0);
  });

  it('plays the procedural sound until the recording is decoded', async () => {
    const { fake, engine, foley, decodeAll } = setup();
    await engine.resume();
    const synth = vi.spyOn(engine, 'play');
    foley.play('land', { intensity: 0.4 });
    expect(synth).toHaveBeenCalledWith('land', expect.objectContaining({ intensity: 0.4 }));

    await decodeAll();
    synth.mockClear();
    const from = fake.nodes.length;
    foley.play('land', { intensity: 0.4 });
    expect(synth).not.toHaveBeenCalled();
    expect(sourcesFrom(fake, from)).toHaveLength(1);
  });

  it('never repeats a footstep take and varies its pitch, with every take in use', async () => {
    const { fake, engine, foley, decodeAll } = setup();
    await engine.resume();
    await decodeAll();
    const from = fake.nodes.length;
    for (let i = 0; i < 60; i += 1) {
      foley.play('footstep');
      fake.currentTime += 0.35;
      for (const source of fake.of<FakeBufferSource & { onended?: () => void }>('bufferSource')) source.onended?.();
    }
    const steps = sourcesFrom(fake, from);
    expect(steps).toHaveLength(60);
    for (let i = 1; i < steps.length; i += 1) expect(steps[i].buffer).not.toBe(steps[i - 1].buffer);
    expect(new Set(steps.map((step) => step.buffer)).size).toBe(4);
    const rates = steps.map((step) => step.playbackRate.value);
    expect(new Set(rates).size).toBeGreaterThan(50);
    expect(Math.min(...rates)).toBeGreaterThanOrEqual(0.92);
    expect(Math.max(...rates)).toBeLessThanOrEqual(1.08);
  });

  it('is louder the harder the landing', async () => {
    const { fake, engine, decodeAll } = setup();
    await engine.resume();
    await decodeAll();
    const level = (intensity: number) => {
      const from = fake.nodes.length;
      // the same random numbers, so both land on the same take
      new FoleyPlayer(engine, mulberry32(5)).play('land', { intensity });
      return (sourcesFrom(fake, from)[0].outputs[0] as FakeGain).gain.value;
    };
    expect(level(1)).toBeGreaterThan(level(0.2) * 2);
  });

  it('rings brass where it bounced', async () => {
    const { fake, engine, foley, decodeAll } = setup();
    await engine.resume();
    await decodeAll();
    const from = fake.nodes.length;
    foley.play('brass', { position: [1, 0, -2] });
    const panner = fake.nodes.slice(from).find((node) => node.kind === 'panner') as FakePanner;
    expect([panner.positionX.value, panner.positionY.value, panner.positionZ.value]).toEqual([1, 0, -2]);
    expect(reaches(sourcesFrom(fake, from)[0], panner)).toBe(true);
  });
});

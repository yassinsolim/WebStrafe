import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../AudioEngine';
import { FOLEY, foleyUrl, type FoleyName } from '../Foley';
import { AWP_BOLT_CYCLE, GunAudio } from '../GunAudio';
import { mulberry32 } from '../audioMath';
import {
  FakeAudioContext,
  asContext,
  reaches,
  type FakeBufferSource,
  type FakeGain,
  type FakeNode,
  type FakePanner,
} from './fakeAudioContext';

const SIZES: Record<string, number> = {
  '/audio/deagle_shot.mp3': 1200,
  '/audio/awp_shot.mp3': 2500,
  '/audio/deagle_reload.mp3': 1800,
  '/audio/awp_reload.mp3': 2400,
};

const foleyUrls = Object.values(FOLEY).flatMap(({ takes }) => takes.map(([file]) => foleyUrl(file)));

async function readyGunAudio({ recordings = true } = {}) {
  const fake = new FakeAudioContext();
  const engine = new AudioEngine({
    createContext: () => asContext(fake),
    fetchArrayBuffer: async (url) => {
      if (!recordings) throw new Error('offline');
      return new Uint8Array(SIZES[url] ?? 1000).buffer;
    },
    random: mulberry32(3),
  });
  const audio = new GunAudio(engine);
  await audio.resume();
  await Promise.all([...Object.keys(SIZES), ...foleyUrls].map((url) => engine.loadSample(url)));
  const foley = (name: FoleyName) => engine.getSample(foleyUrl(FOLEY[name].takes[0][0]));
  return { audio, engine, fake, foley };
}

function newSources(fake: FakeAudioContext, from: number): FakeBufferSource[] {
  return fake.nodes.slice(from).filter((node) => node.kind === 'bufferSource') as FakeBufferSource[];
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('GunAudio browser readiness', () => {
  it('reports running after resuming from a player gesture', async () => {
    const fake = new FakeAudioContext();
    fake.state = 'suspended';
    const engine = new AudioEngine({ createContext: () => asContext(fake), fetchArrayBuffer: async () => new ArrayBuffer(8) });
    const audio = new GunAudio(engine);
    await expect(audio.resume()).resolves.toBe('running');
    audio.dispose();
  });

  it('surfaces unavailable Web Audio once without throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('window', {});
    const audio = new GunAudio(new AudioEngine({ fetchArrayBuffer: async () => new ArrayBuffer(8) }));

    await expect(audio.resume()).resolves.toBe('unavailable');
    await expect(audio.resume()).resolves.toBe('unavailable');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(() => audio.shot('deagle')).not.toThrow();
  });
});

describe('GunAudio playback', () => {
  it('plays each weapon recording at its own level over a thump and lets shots overlap', async () => {
    const { audio, engine, fake, foley } = await readyGunAudio();
    const count = fake.nodes.length;
    audio.shot('deagle');
    audio.shot('deagle');
    const shots = newSources(fake, count);
    const deagle = engine.getSample('/audio/deagle_shot.mp3');
    expect(shots.map((source) => source.buffer)).toEqual([deagle, foley('gunThump'), deagle, foley('gunThump')]);
    expect(shots.every((source) => source.stops.length === 1)).toBe(true);
    expect((shots[0].outputs[0] as FakeGain).gain.value).toBeCloseTo(0.52);
    expect(shots.every((source) => reaches(source, engine.getBus('effects') as unknown as FakeNode))).toBe(true);

    const next = fake.nodes.length;
    audio.shot('awp');
    const awp = newSources(fake, next);
    // the crack, its low end and its tail all start with the trigger, the bolt follows
    const atTrigger = awp.filter((source) => source.starts[0].when < fake.currentTime + 0.01);
    expect(atTrigger.map((source) => source.buffer)).toEqual([
      engine.getSample('/audio/awp_shot.mp3'), foley('gunThump'), foley('valleyTail'),
    ]);
    expect((awp[0].outputs[0] as FakeGain).gain.value).toBeCloseTo(0.62);
  });

  it('schedules the authored reload cues on the audio clock', async () => {
    const { audio, fake } = await readyGunAudio();
    const count = fake.nodes.length;
    audio.reload('deagle');
    const cues = newSources(fake, count);
    const t0 = fake.currentTime + 0.002;
    expect(cues.map((cue) => cue.starts[0].when - t0)).toEqual([0.36, 0.43, 1.98, 2.12].map((v) => expect.closeTo(v, 5)));
    expect(cues.map((cue) => cue.starts[0].offset)).toEqual([0, 0.5, 1.05, 1.24]);
    expect(cues.map((cue) => cue.starts[0].duration)).toEqual([0.23, 0.38, 0.19, 0.26].map((v) => expect.closeTo(v, 5)));

    const next = fake.nodes.length;
    audio.reload('awp');
    const awpCues = newSources(fake, next);
    expect(awpCues.map((cue) => cue.starts[0].when - t0)).toEqual([0.4, 0.5, 1.78, 2.03].map((v) => expect.closeTo(v, 5)));
    expect(awpCues.map((cue) => cue.starts[0].offset)).toEqual([0, 0.55, 1.25, 1.6]);
  });

  it('cancels pending reload cues on weapon switch', async () => {
    const { audio, fake } = await readyGunAudio();
    const count = fake.nodes.length;
    audio.reload('deagle');
    const cues = newSources(fake, count);
    audio.stopReload();
    for (const cue of cues) {
      // natural stop plus the cancel, which lands before the cue would start
      expect(cue.stops).toHaveLength(2);
      expect(cue.stops[1]).toBeLessThan(cue.starts[0].when);
    }
  });

  it('places remote shots in the world', async () => {
    const { audio, engine, fake } = await readyGunAudio();
    engine.setListener([0, 1.6, 0], [0, 0, -1]);
    const count = fake.nodes.length;
    audio.shotAt('awp', [30, 2, -50]);
    const panner = fake.nodes.slice(count).find((node) => node.kind === 'panner') as FakePanner;
    expect([panner.positionX.value, panner.positionY.value, panner.positionZ.value]).toEqual([30, 2, -50]);
    // no layer of someone else's shot plays inside the listener's head
    const sources = newSources(fake, count);
    expect(sources).toHaveLength(3);
    const panners = fake.nodes.slice(count).filter((node) => node.kind === 'panner');
    for (const source of sources) expect(panners.some((node) => reaches(source, node))).toBe(true);
  });

  it('cycles the awp bolt after a shot and cancels it on switch', async () => {
    const { audio, fake, foley } = await readyGunAudio();
    const count = fake.nodes.length;
    audio.shot('awp');
    const bolt = newSources(fake, count).slice(3);
    const t0 = fake.currentTime + 0.002;
    expect(bolt.map((source) => source.buffer)).toEqual(AWP_BOLT_CYCLE.map((step) => foley(step.sound)));
    expect(bolt.map((source) => source.starts[0].when - t0)).toEqual(AWP_BOLT_CYCLE.map((step) => expect.closeTo(step.delaySec, 5)));
    audio.stopReload();
    expect(bolt.every((source) => source.stops[1] < source.starts[0].when)).toBe(true);
  });

  it('gives each hit confirmation and the dry trigger its own recording', async () => {
    const { audio, fake, foley } = await readyGunAudio();
    const count = fake.nodes.length;
    audio.confirm('normal');
    audio.confirm('headshot');
    audio.confirm('kill');
    audio.dryFire();
    expect(newSources(fake, count).map((source) => source.buffer)).toEqual(
      (['hitTick', 'headshotDink', 'killConfirm', 'dryFire'] as const).map(foley),
    );
  });

  it('falls back to the procedural bolt and confirms when the recordings do not load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { audio, engine } = await readyGunAudio({ recordings: false });
    const play = vi.spyOn(engine, 'play');
    audio.shot('awp');
    audio.confirm('normal');
    audio.confirm('headshot');
    audio.confirm('kill');
    audio.dryFire();
    expect(play.mock.calls.map(([name, options]) => [name, options?.delay])).toEqual([
      ['awpBoltUp', 0.45], ['awpBoltBack', 0.51], ['awpBoltForward', 0.77], ['awpBoltDown', 0.87],
      ['hitmarker', undefined], ['headshot', undefined], ['killConfirm', undefined], ['dryFire', undefined],
    ]);
  });
});

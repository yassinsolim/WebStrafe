import { describe, expect, it } from 'vitest';
import { KNIVES } from '../../combat/knives';
import { AWP_BOLT_CYCLE } from '../../audio/GunAudio';
import { applyEase, retime, sampleKeys, seqWeights, type Clip, type SeqKey, type SeqWeights } from '../clips';
import { AWP_CLIPS, DEAGLE_CLIPS } from '../viewmodelClips';
import { knifeAttackContactTime, knifeClip, knifeDrawStyle, knifeInspectCount, knifeInspectStyle } from '../knifeClips';
import { KNIFE_ATTACK_FITS } from '../knifeAttackFits';
import { fittedAttackPoses, KNIFE_POSES } from '../knifePoses';
import { gripKindFor } from '../knifeGrips';
import { FIREARM_TIMINGS } from '../../combat/FirearmTiming';

describe('clip sampling', () => {
  it('holds the ends and interpolates with eases', () => {
    const keys = [[0, 0], [1, 10, 'linear'], [2, 0, 'inOut']] as const;
    expect(sampleKeys(keys, -1)).toBe(0);
    expect(sampleKeys(keys, 0.5)).toBeCloseTo(5);
    expect(sampleKeys(keys, 1.5)).toBeCloseTo(5);
    expect(sampleKeys(keys, 5)).toBe(0);
    expect(applyEase('out', 0.5)).toBeGreaterThan(0.5);
    expect(applyEase('step', 0.99)).toBe(0);
    // an 'out' sets off from rest instead of at full speed, then does most of its move early
    expect(applyEase('out', 1e-3) / 1e-3).toBeLessThan(0.05);
    expect(applyEase('out', 0.5)).toBeGreaterThan(0.6);
  });

  it('retimes keys and events', () => {
    const clip = retime(DEAGLE_CLIPS.reload, 1.665);
    expect(clip.duration).toBeCloseTo(1.665);
    expect(clip.events?.[0][0]).toBeCloseTo(DEAGLE_CLIPS.reload.events![0][0] / 2);
  });

  it('reloads start with the magazine sounds and play the slide or bolt with them', () => {
    for (const clips of [DEAGLE_CLIPS, AWP_CLIPS]) {
      const names = clips.reload.events!.map(([, name]) => name);
      expect(names[0]).toBe('sound:mag_out');
      expect(names).toContain('sound:mag_in');
    }
  });

  it('runs a pose sequence through its keys at speed and rests only where it says', () => {
    const seq: SeqKey[] = [[0, 'idle'], [0.1, 'wind', 'out'], [0.2, 'cut', 'linear'], [0.3, 'end', 'linear'], [0.4, 'end'], [0.6, 'idle', 'inOut']];
    const values = [0, 1, 3, 4, 4, 0];
    const at: SeqWeights = { keys: [0, 0, 0, 0], weights: [0, 0, 0, 0] };
    const sample = (t: number) => {
      seqWeights(seq, t, at);
      expect(at.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      return at.keys.reduce((sum, key, s) => sum + values[key] * at.weights[s], 0);
    };
    const speed = (t: number, side: 1 | -1) => (sample(t + side * 1e-6) - sample(t)) / (side * 1e-6);
    expect(sample(-1)).toBe(0);
    expect(sample(9)).toBe(0);
    for (const [t] of seq) expect(sample(t)).toBeCloseTo(values[seq.findIndex((k) => k[0] === t)], 9);
    // the cut and the end of the swing are passed through at the speed of the line between their neighbours
    expect(speed(0.2, -1)).toBeCloseTo(speed(0.2, 1), 3);
    expect(speed(0.2, 1)).toBeCloseTo((4 - 1) / 0.2, 3);
    // rests: an 'out' key, a hold and the end
    expect(Math.abs(speed(0.1, -1))).toBeLessThan(1e-3);
    expect(Math.abs(speed(0.1, 1))).toBeLessThan(1e-3);
    expect(Math.abs(speed(0.35, 1))).toBeLessThan(1e-3);
    expect(Math.abs(speed(0.6, -1))).toBeLessThan(1e-3);
    expect(retime({ duration: 0.6, tracks: {}, seq }, 1.2).seq?.[2][0]).toBeCloseTo(0.4);
  });

  it('sets only a fitted (linear) sequence off at speed', () => {
    const at: SeqWeights = { keys: [0, 0, 0, 0], weights: [0, 0, 0, 0] };
    const value = (seq: SeqKey[], t: number) => {
      seqWeights(seq, t, at);
      return at.keys.reduce((sum, key, s) => sum + key * at.weights[s], 0);
    };
    // key index stands in for the pose: 0 -> 1 over 0.2 s
    expect(value([[0, 'a'], [0.2, 'b', 'linear'], [0.4, 'c', 'linear']], 1e-6) / 1e-6).toBeCloseTo(1 / 0.2, 2);
    expect(value([[0, 'low'], [0.2, 'raise', 'out']], 1e-6) / 1e-6).toBeCloseTo(0, 3);
    expect(value([[0, 'a'], [0.2, 'b', 'inOut']], 1e-6) / 1e-6).toBeCloseTo(0, 3);
    // rest to rest follows the ease
    expect(value([[0, 'low'], [0.2, 'raise', 'out']], 0.1)).toBeCloseTo(applyEase('out', 0.5), 9);
    seqWeights([[0, 'idle']], 0.3, at);
    expect(at.keys).toEqual([0, 0, 0, 0]);
    expect(at.weights).toEqual([0, 1, 0, 0]);
  });
});

describe('viewmodel clips', () => {
  it('places knife contact cues at each grip family\'s attack phase', () => {
    for (const def of KNIVES) {
      const ring = def.id === 'karambit' || def.id === 'talon';
      const pair = def.id === 'shadow_daggers';
      expect(knifeAttackContactTime(def, 'slashA'), def.id).toBe(pair ? 0.12 : 0.1);
      expect(knifeAttackContactTime(def, 'slashB'), def.id).toBe(pair ? 0.12 : 0.1);
      expect(knifeAttackContactTime(def, 'stab'), def.id).toBe(ring ? 0.3 : 0.13);
      expect(knifeAttackContactTime(def, 'backstab'), def.id).toBe(pair ? 0.38 : ring ? 0.36 : 0.18);
      for (const action of ['slashA', 'slashB', 'stab', 'backstab'] as const) {
        expect(knifeAttackContactTime(def, action), `${def.id} ${action}`).toBeLessThan(knifeClip(def, action).duration);
      }
    }
  });

  it('finish every gun clip before the gun can act again', () => {
    expect(DEAGLE_CLIPS.fire.duration * 1000).toBeLessThanOrEqual(FIREARM_TIMINGS.deagle.fireIntervalMs);
    expect(AWP_CLIPS.fire.duration * 1000).toBeLessThanOrEqual(FIREARM_TIMINGS.awp.fireIntervalMs);
    expect(DEAGLE_CLIPS.reload.duration * 1000).toBeCloseTo(FIREARM_TIMINGS.deagle.reloadMs, -1);
    expect(AWP_CLIPS.reload.duration * 1000).toBeCloseTo(FIREARM_TIMINGS.awp.reloadMs, -1);
  });

  it('closes the awp bolt and returns the hand before the next shot', () => {
    const fire = AWP_CLIPS.fire;
    const end = fire.duration;
    expect(sampleKeys(fire.tracks.boltBack, end)).toBe(0);
    expect(sampleKeys(fire.tracks.boltLift, end)).toBe(0);
    expect(sampleKeys(fire.tracks.rightOnBolt, end)).toBe(0);
    expect(Math.max(...fire.tracks.boltBack.map((k) => k[1]))).toBe(1);
  });

  it('throws the case while the action is open', () => {
    const ejectTime = (events: Clip['events']) => events!.find(([, name]) => name === 'eject')![0];
    expect(sampleKeys(AWP_CLIPS.fire.tracks.boltBack, ejectTime(AWP_CLIPS.fire.events))).toBe(1);
    expect(sampleKeys(DEAGLE_CLIPS.fire.tracks.slide, ejectTime(DEAGLE_CLIPS.fire.events))).toBeGreaterThan(0.9);
  });

  it('plays each bolt sound while that part of the bolt moves', () => {
    const cycles: Array<[string, Clip, Record<string, number>]> = [
      ['fire', AWP_CLIPS.fire, Object.fromEntries(AWP_BOLT_CYCLE.map((step) => [step.sound, step.delaySec]))],
      ...(['draw', 'reload'] as const).map((name): [string, Clip, Record<string, number>] => {
        const at = Object.fromEntries(AWP_CLIPS[name].events!.map(([time, event]) => [event, time]));
        return [name, AWP_CLIPS[name], {
          boltUp: at['sound:bolt_up'], boltBack: at['sound:bolt_back'], boltForward: at['sound:bolt_forward'], boltDown: at['sound:bolt_down'],
        }];
      }),
    ];
    for (const [name, clip, cues] of cycles) {
      // [rest, open start, open end, close start, close end]
      const [, liftFrom, liftTo, dropFrom, dropTo] = clip.tracks.boltLift.map(([time]) => time);
      const [, backFrom, backTo, forwardFrom, forwardTo] = clip.tracks.boltBack.map(([time]) => time);
      const moves = { boltUp: [liftFrom, liftTo], boltBack: [backFrom, backTo], boltForward: [forwardFrom, forwardTo], boltDown: [dropFrom, dropTo] };
      for (const [cue, [from, to]] of Object.entries(moves)) {
        expect(cues[cue], `${name} ${cue}`).toBeGreaterThanOrEqual(from - 0.025);
        expect(cues[cue], `${name} ${cue}`).toBeLessThan(to);
      }
    }
  });

  it('gives every knife a draw, an inspect and attacks that end at rest', () => {
    for (const def of KNIVES) {
      const clips = (['draw', 'inspect', 'slashA', 'slashB', 'stab', 'backstab'] as const).map((name) => [name, knifeClip(def, name)] as const);
      clips.push(['inspect', knifeClip(def, 'inspect', 1)]);
      for (const [name, clip] of clips) {
        expect(clip.duration, `${def.id} ${name}`).toBeGreaterThan(0.3);
        for (const channel of ['px', 'py', 'pz', 'rx', 'ry', 'rz', 'tossY', 'gripOpen', 'watch', 'ringHold', 'thumbOpener', 'leftDrop',
          'raise', 'show', 'showB', 'hook', 'hookB', 'cock', 'strike']) {
          const keys = clip.tracks[channel];
          if (keys) expect(sampleKeys(keys, clip.duration), `${def.id} ${name} ${channel}`).toBeCloseTo(0, 5);
        }
      }
    }
  });

  it('walks every knife clip through poses its grip has, ending at rest', () => {
    for (const def of KNIVES) {
      const poses = { ...KNIFE_POSES[gripKindFor(def)].poses, ...fittedAttackPoses(def.id) };
      for (const name of ['draw', 'inspect', 'slashA', 'slashB', 'stab', 'backstab'] as const) {
        for (const variant of [0, 1]) {
          const clip = knifeClip(def, name, variant);
          for (const seq of [clip.seq, clip.seqL]) {
            if (!seq) continue;
            for (const [t, pose] of seq) {
              expect(pose === 'idle' || pose in poses, `${def.id} ${name} ${pose}`).toBe(true);
              expect(t).toBeLessThanOrEqual(clip.duration);
            }
            expect(seq[seq.length - 1][1], `${def.id} ${name} ends`).toBe('idle');
            for (let i = 1; i < seq.length; i += 1) expect(seq[i][0]).toBeGreaterThanOrEqual(seq[i - 1][0]);
          }
          if (name === 'draw') expect(clip.seq?.[0][1], `${def.id} draws from low`).toBe('low');
        }
      }
    }
  });

  it('cuts through the crosshair fast enough to read as the hit', () => {
    for (const def of KNIVES) {
      for (const name of ['slashA', 'slashB'] as const) {
        const fit = KNIFE_ATTACK_FITS[def.id]?.[name];
        if (fit) {
          // fitted to cs2: the hand or the blade tip passes near the middle of the screen by then
          // (a ring knife's claw trails the hand)
          const near = fit.keys.some((k) => {
            const tipX = k[1] + k[4] * 0.18;
            const tipZ = k[3] + k[6] * 0.18;
            const across = (x: number, z: number) => Math.abs(x / (-z * 1.199)) < 0.35;
            return k[0] <= 0.16 && (across(tipX, tipZ) || across(k[1], k[3]));
          });
          expect(near, `${def.id} ${name}`).toBe(true);
          continue;
        }
        const clip = knifeClip(def, name);
        const keys = [...(clip.seq ?? []), ...(clip.seqL ?? [])];
        const cut = keys.find(([, pose]) => pose.startsWith('cut') || pose === 'jab');
        expect(cut, `${def.id} ${name}`).toBeDefined();
        expect(cut![0], `${def.id} ${name}`).toBeLessThanOrEqual(0.16);
      }
    }
  });

  it('gives every knife but the push daggers a rare inspect of its own', () => {
    for (const def of KNIVES) {
      const rare = knifeClip(def, 'inspect', 1);
      if (def.shape.pair) {
        expect(knifeInspectCount(def), def.id).toBe(1);
        continue;
      }
      if (def.id === 'skeleton') continue;
      expect(knifeInspectCount(def), def.id).toBe(2);
      expect(rare, def.id).not.toBe(knifeClip(def, 'inspect'));
    }
  });

  it('matches knife mechanisms to fitting styles', () => {
    const byId = new Map(KNIVES.map((def) => [def.id, def]));
    expect(knifeDrawStyle(byId.get('butterfly')!)).toBe('balisong_open');
    expect(knifeInspectStyle(byId.get('butterfly')!)).toBe('balisong');
    expect(knifeInspectStyle(byId.get('karambit')!)).toBe('ring_spin');
    expect(knifeDrawStyle(byId.get('flip')!)).toBe('flip_open');
    expect(knifeInspectStyle(byId.get('shadow_daggers')!)).toBe('dagger_pair');
    expect(knifeInspectStyle(byId.get('bowie')!)).toBe('heavy_show');
    expect(knifeDrawStyle(byId.get('stiletto')!)).toBe('switch_open');
    expect(knifeDrawStyle(byId.get('bowie')!)).toBe('toss_flip');
    expect(knifeDrawStyle(byId.get('gut')!)).toBe('unsheathe');
    expect(knifeDrawStyle(byId.get('m9_bayonet')!)).toBe('spin_draw');
    expect(knifeInspectStyle(byId.get('m9_bayonet')!)).toBe('twirl');
    expect(knifeDrawStyle(byId.get('karambit')!)).toBe('spin_in');
    expect(knifeDrawStyle(byId.get('talon')!)).toBe('spin_in');
    expect(knifeDrawStyle(byId.get('skeleton')!)).toBe('skeleton_spin');
    expect(knifeInspectStyle(byId.get('skeleton')!)).toBe('skeleton_ring');
  });

  it('marks closing separately and gives every inspect quiet hand movement cues', () => {
    for (const def of KNIVES) {
      for (const variant of [0, 1]) {
        const clip = knifeClip(def, 'inspect', variant);
        const events = clip.events ?? [];
        expect(events.filter(([, name]) => name === 'sound:knife_cloth'), def.id).toHaveLength(2);
        for (const [index, [time]] of events.entries()) {
          expect(time, def.id).toBeGreaterThanOrEqual(index > 0 ? events[index - 1][0] : 0);
          expect(time, def.id).toBeLessThan(clip.duration);
        }
      }
    }
    for (const id of ['flip', 'stiletto']) {
      const clip = knifeClip(KNIVES.find(def => def.id === id)!, 'inspect');
      expect(clip.events?.some(([, name]) => name === 'sound:knife_close'), id).toBe(true);
      expect(clip.events?.some(([, name]) => name === 'sound:knife_open'), id).toBe(true);
    }
  });

  it('shows the watch in every gun inspect', () => {
    for (const clip of [DEAGLE_CLIPS.inspect, AWP_CLIPS.inspect]) {
      expect(Math.max(...clip.tracks.watch.map((k) => k[1]))).toBe(1);
    }
  });
});

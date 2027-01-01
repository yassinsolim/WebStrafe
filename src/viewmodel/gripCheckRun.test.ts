import { describe, expect, it, vi } from 'vitest';
import type { ViewmodelSystem } from './ViewmodelSystem';
import { GRIP_CHECK_FRAMES } from './gripCheckRun';
import { KNIVES } from '../combat/knives';
import { knifeInspectCount } from './knifeClips';

describe('GRIP_CHECK_FRAMES', () => {
  it('opens at idle and holds every action the check sweeps', () => {
    expect(GRIP_CHECK_FRAMES[0]).toEqual(['idle', 0]);
    const actions = new Set(GRIP_CHECK_FRAMES.map(([action]) => action));
    expect([...actions]).toEqual(['idle', 'draw', 'slashA', 'slashB', 'stab', 'backstab', 'inspect']);
  });

  it('carries the exact sample times for each action', () => {
    const timesFor = (action: string) =>
      GRIP_CHECK_FRAMES.filter(([a]) => a === action).map(([, t]) => t);
    expect(timesFor('draw')).toEqual([0.15, 0.4, 0.7, 1.2]);
    expect(timesFor('slashA')).toEqual([0.07, 0.19]);
    expect(timesFor('slashB')).toEqual([0.19]);
    expect(timesFor('stab')).toEqual([0.2, 0.36]);
    expect(timesFor('backstab')).toEqual([0.25]);
    expect(timesFor('inspect')).toEqual([0.6, 1.0, 1.6, 2.2, 2.9]);
  });

  it('covers every knife catalog id and two hands only for the daggers', () => {
    for (const knife of KNIVES) {
      // the pair flag on the def decides the second pass, daggers get both
      const pair = knife.shape.pair ?? false;
      expect(pair).toBe(knife.id === 'shadow_daggers');
    }
  });
});

/** a viewmodel stub that only answers the calls the check loop makes */
const vmStub = (durations: Partial<Record<string, number>>): ViewmodelSystem =>
  ({
    equip: vi.fn(),
    setPaused: vi.fn(),
    setKnife: vi.fn(),
    setInspectVariant: vi.fn(),
    knifeActionDuration: (action: string) => durations[action] ?? 1,
    seek: vi.fn(),
    debugGrip: () => ({ kind: 'stub', source: 'stub' }), // one live debug object per frame
    checkWrist: () => null,
    checkKnifeGrip: () => ({ digits: [], indexToRing: null, indexKnuckleInKnife: [0, 0, 0] }),
    checkKnifeAttachment: () => null,
    debugGripOpen: () => 0,
    debugChannel: () => 0,
    getKnifeObjects: () => [{ userData: { source: 'glb' } }],
  }) as unknown as ViewmodelSystem;

describe('runGripCheck', () => {
  it('with a zero step it walks the fixed frame table for each knife', async () => {
    const { runGripCheck } = await import('./gripCheckRun');
    const vm = vmStub({});
    const reports = await runGripCheck(vm, 0);
    // every knife poses the fixed frame table on its usual pass; only the daggers add the left hand
    expect(reports.every((r) => r.side === 'r' || r.knife === 'shadow_daggers')).toBe(true);
    expect(reports.every((r) => r.check.digits.length === 0 && r.check.indexKnuckleInKnife[0] === 0)).toBe(true);
    // with step 0 the usual pass walks the table and the rare pass repeats only the inspect rows
    const usualOnly = reports.filter((r) => r.variant === 0 && r.knife === 'karambit');
    const rareOnly = reports.filter((r) => r.variant === 1 && r.knife === 'karambit');
    expect(usualOnly).toHaveLength(GRIP_CHECK_FRAMES.length);
    const inspectRows = GRIP_CHECK_FRAMES.filter(([action]) => action === 'inspect').length;
    expect(rareOnly.length % inspectRows).toBe(0); // whole loops of the inspect rows
    expect([...new Set(reports.map((r) => r.source))]).toEqual(['stub']);
  });

  it('the daggers are the pair, so they report both hands', async () => {
    const { runGripCheck } = await import('./gripCheckRun');
    const vm = vmStub({});
    const reports = await runGripCheck(vm, 0);
    const daggers = reports.filter((r) => r.knife === 'shadow_daggers');
    expect(new Set(daggers.map((r) => r.side))).toEqual(new Set(['r', 'l']));
    const single = reports.filter((r) => r.knife === 'karambit');
    expect(new Set(single.map((r) => r.side))).toEqual(new Set(['r']));
  });

  it('the rare inspect gets its own sweep for knives that have one', async () => {
    const { runGripCheck } = await import('./gripCheckRun');
    const withRare = KNIVES.filter((k) => knifeInspectCount(k) > 1);
    expect(withRare.length).toBeGreaterThan(0); // the catalog does ship a rare inspect
    const vm = vmStub({ inspect: 2.9 });
    const reports = await runGripCheck(vm, 0.5);
    const rareTimes = new Set(reports.filter((r) => r.variant === 1).map((r) => r.t));
    // step 0.5 sweeps 0, 0.5 ... and caps the sweep at the last step under 2.9 s
    expect(rareTimes.has(0)).toBe(true);
    expect(rareTimes.has(2.5)).toBe(true);
    // the rare pass poses the rare variant only for those knives
    const rareKnives = new Set(reports.filter((r) => r.variant === 1).map((r) => r.knife));
    for (const knife of withRare) expect(rareKnives.has(knife.id)).toBe(true);
    expect(rareKnives.size).toBe(withRare.length);
  });
});

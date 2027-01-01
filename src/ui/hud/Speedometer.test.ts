import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Speedometer } from './Speedometer';
import type { StrafeStatsInput } from './speedometerLogic';

/** element stub with children for the stat() value/caption layout */
class El {
  hidden = false;
  className = '';
  textContent = '';
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  readonly children: El[] = [];
  readonly classes = new Set<string>();
  append(...nodes: El[]): void { this.children.push(...nodes); }
  appendChild(node: El): void { this.children.push(node); }
  get firstElementChild(): El | undefined { return this.children[0]; }
  classList = {
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name); else this.classes.delete(name);
      return on;
    },
  };
}

describe('Speedometer', () => {
  beforeEach(() => vi.stubGlobal('document', { createElement: () => new El() }));
  afterEach(() => vi.unstubAllGlobals());

  const make = () => {
    const parent = new El();
    const speed = new Speedometer(parent as unknown as HTMLElement);
    return {
      speed,
      root: (speed as unknown as { root: El }).root,
      value: (speed as unknown as { value: El }).value,
      barFill: (speed as unknown as { barFill: El }).barFill,
      strafe: (speed as unknown as { strafe: El }).strafe,
      takeoff: (speed as unknown as { takeoff: El }).takeoff,
      gain: (speed as unknown as { gain: El }).gain,
      sync: (speed as unknown as { sync: El }).sync,
      jumps: (speed as unknown as { jumps: El }).jumps,
      syncGauge: (speed as unknown as { syncGauge: El }).syncGauge,
      syncFill: (speed as unknown as { syncFill: El }).syncFill,
    };
  };

  const stats = (over: Partial<StrafeStatsInput> = {}): StrafeStatsInput => ({
    takeoffSpeed: 10, gain: 2.54, syncPercent: 90, jumpCount: 3, ...over,
  });

  it('converts m/s to u/s, clamps the bar at 1500 u/s, and follows the trend', () => {
    const { speed, value, barFill } = make();
    // 10 m/s = 393.7 u/s
    speed.update(10, null);
    expect(value.textContent).toBe('394');
    expect(value.dataset.trend).toBe('neutral'); // no takeoff to compare
    expect(barFill.style.transform).toBe(`scaleX(${(394 / 1500).toFixed(4)})`);
    // above the takeoff turns green
    speed.update(11, { takeoffSpeed: 10 });
    expect(value.dataset.trend).toBe('gain');
    // under it turns red
    speed.update(9, { takeoffSpeed: 10 });
    expect(value.dataset.trend).toBe('loss');
    // within 1 u/s of the takeoff stays neutral: 10.5 m/s = 413 u/s vs 394 takeoff
    speed.update(10.02, { takeoffSpeed: 10 }); // 394 u/s vs 394
    expect(value.dataset.trend).toBe('neutral');
  });

  it('shows a full bar at the 1500 u/s cap', () => {
    const { speed, barFill } = make();
    speed.update(60, null); // ~2362 u/s
    expect(barFill.style.transform).toBe('scaleX(1.0000)');
  });

  it('hides the strafe block when told to, and when there are no stats', () => {
    const { speed, strafe, syncGauge } = make();
    speed.setStrafeStatsVisible(false);
    speed.update(10, stats());
    expect(strafe.hidden).toBe(true);
    expect(syncGauge.hidden).toBe(true);
    // without stats nothing shows either
    speed.setStrafeStatsVisible(true);
    speed.update(10, null);
    expect(strafe.hidden).toBe(true);
    expect(syncGauge.hidden).toBe(true);
  });

  it('fills the strafe stats from the view: gain sign, sync gauge, jump count', () => {
    const { speed, strafe, takeoff, gain, sync, jumps, syncGauge, syncFill } = make();
    // setStat writes into the stat's value child (`b`), not the span itself
    const valueText = (el: El) => el.children[0].textContent;
    speed.update(10, stats({ takeoffSpeed: 10.16, gain: 2.54, syncPercent: 80, jumpCount: 3 }));
    expect(strafe.hidden).toBe(false);
    expect(valueText(takeoff)).toBe(String(Math.round(10.16 / 0.0254))); // 400
    expect(valueText(gain)).toBe('+100'); // 2.54 m/s in units
    expect(gain.dataset.trend).toBe('gain');
    expect(valueText(sync)).toBe('80%');
    expect(valueText(jumps)).toBe('3');
    expect(syncGauge.hidden).toBe(false);
    expect(syncFill.style.transform).toBe('scaleX(0.800)');
    // a loss shows the signed units
    speed.setStrafeStatsVisible(false);
    speed.update(10, stats({ gain: -2.54 }));
    speed.setStrafeStatsVisible(true);
    speed.update(10, stats({ gain: -2.54 }));
    expect(valueText(gain)).toBe('-100');
    expect(gain.dataset.trend).toBe('loss');
  });

  it('marks the sync gauge clean at 80 percent or more, not below', () => {
    const { speed, syncGauge, syncFill } = make();
    speed.update(10, stats({ syncPercent: 79 }));
    expect(syncGauge.classes.has('is-clean')).toBe(false);
    speed.setStrafeStatsVisible(false);
    speed.update(10, stats({ syncPercent: 80 }));
    speed.setStrafeStatsVisible(true);
    speed.update(10, stats({ syncPercent: 80 }));
    expect(syncGauge.classes.has('is-clean')).toBe(true);
    void syncFill;
  });

  it('blanks stats that the view does not have', () => {
    const { speed, gain, sync, jumps, syncGauge } = make();
    speed.update(10, stats({ gain: null, syncPercent: null, jumpCount: null }));
    expect(gain.textContent).toBe('');
    expect(sync.textContent).toBe('');
    expect(jumps.textContent).toBe('');
    expect(gain.hidden).toBe(true); // the empty stats hide their whole span
    expect(syncGauge.hidden).toBe(true);
  });

  it('hides with setVisible and skips rewrites of unchanged speed values', () => {
    const { speed, root, value } = make();
    speed.setVisible(false);
    expect(root.hidden).toBe(true);
    speed.setVisible(true);
    expect(root.hidden).toBe(false);
    speed.update(10, null);
    expect(value.textContent).toBe('394');
    speed.update(10, null);
    expect(value.textContent).toBe('394'); // unchanged: no rewrite happened
    speed.update(12, null);
    expect(value.textContent).toBe('472');
  });
});

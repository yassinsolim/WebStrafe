import { describe, expect, it, vi } from 'vitest';
import { Radar, type RadarFrame } from './Radar';

/** a fake triangle geometry: positions + index, read like three's BufferAttribute */
const geometryOf = (verts: number[][], triangles: number[][]) => ({
  getAttribute: (name: string) => {
    expect(name).toBe('position');
    return { getX: (i: number) => verts[i][0], getY: (i: number) => verts[i][1], getZ: (i: number) => verts[i][2] };
  },
  getIndex: () => ({ count: triangles.length * 3, getX: (i: number) => triangles[Math.floor(i / 3)][i % 3] }),
});

/** one flat 2x2 square at y=0: covers the plan draw and canvas sizing */
const square = () => geometryOf(
  // wound counter-clockwise seen from above, so the computed face normal points up (ny > 0)
  [[0, 0, 0], [0, 0, 2], [2, 0, 2], [2, 0, 0]],
  [[0, 1, 2], [0, 2, 3]],
);

/** canvas stub: a real canvas tag would need a browser */
class FakeCanvas {
  className = '';
  width = 0;
  height = 0;
  style: Record<string, string> = {};
  remove(): void {}
  getContext: (kind: string) => Record<string, unknown> | null = () => ({
    fillStyle: '', strokeStyle: '', lineWidth: 0,
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
  });
}

/** counting elements, like the other hud tests */
class El {
  hidden = false;
  className = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  removed = false;
  readonly children: El[] = [];
  append(...nodes: El[]): void { this.children.push(...nodes); }
  appendChild(node: El): void { this.children.push(node); }
  prepend(node: El): void { this.children.unshift(node); }
  remove(): void { this.removed = true; }
}

/** wires the radar with the fake element factory, exposing the root and turn */
const make = () => {
  const created: El[] = [];
  const track = (el: El | FakeCanvas): El => {
    // only real elements go into the created list; canvases just get tracked by identity
    const element = el instanceof El ? el : (el as unknown as El);
    created.push(element);
    return element;
  };
  const parent = track(new El());
  vi.stubGlobal('document', {
    createElement: (tag: string) => track(tag === 'canvas' ? new FakeCanvas() : new El()),
  });
  const radar = new Radar(parent as unknown as HTMLElement);
  const root = (radar as unknown as { root: El }).root;
  const turn = (radar as unknown as { turn: El }).turn;
  return { radar, parent, root, turn, created };
};

const frame = (overrides: Partial<RadarFrame> = {}): RadarFrame => ({
  nowMs: 1_000,
  position: { x: 0, z: 0 },
  yawRad: 0,
  targets: [],
  canSee: () => true,
  ...overrides,
});

/** elements created and not since removed */
const live = (created: El[], className: string): El[] => created.filter((el) => el.className === className && !el.removed);

describe('Radar plan lifecycle', () => {
  it('starts hidden, gains a plan only from a valid geometry, reports hasPlan', () => {
    const { radar, root, turn } = make();
    expect(root.hidden).toBe(true);
    radar.setPlan(null);
    expect(radar.hasPlan()).toBe(false);
    radar.setPlan(square() as never);
    expect(radar.hasPlan()).toBe(true);
    expect(turn.children[0].className).toBe('hud-radar-plan');
    // an all-vertical geometry draws no plan
    radar.setPlan(geometryOf(
      [[0, 0, 0], [2, 1, 0], [2, 0, 2]],
      [[0, 1, 2]],
    ) as never);
    expect(radar.hasPlan()).toBe(false);
  });

  it('sets the plan canvas box from the geometry bounds at scale, oversampled internally', () => {
    const { radar, turn } = make();
    radar.setPlan(square() as never);
    const plan = turn.children[0] as unknown as FakeCanvas;
    // 2m wide/deep at scale 3.1, internal canvas at 2x
    expect([plan.width, plan.height]).toEqual([13, 13]);
    expect(plan.style.width).toBe('6.2px');
    expect(plan.style.left).toBe('0px');
  });

  it('hides and clears dots when visibility turns off, restoring on show', () => {
    const { radar, root, created } = make();
    radar.setPlan(square() as never);
    radar.setVisible(true);
    expect(root.hidden).toBe(false);
    radar.update(frame({ targets: [{ id: 'a', position: [1, 0, 1] as const, alive: true }] }));
    expect(live(created, 'hud-radar-dot')).toHaveLength(1);
    radar.setVisible(false);
    expect(root.hidden).toBe(true);
    radar.setVisible(true);
    // the stale dot was dropped while hidden: only one update needs to run
    radar.update(frame({ nowMs: 5_000 }));
    expect(live(created, 'hud-radar-dot')).toHaveLength(0);
  });
});

describe('Radar.update', () => {
  it('turns the plan against the yaw and pans it by the scaled position', () => {
    const { radar, turn } = make();
    radar.setPlan(square() as never);
    radar.setVisible(true);
    radar.update(frame({ yawRad: 1.5, position: { x: 3, z: -2 } }));
    expect(turn.style.transform).toBe(`rotate(1.5000rad) translate(${(-3 * 3.1).toFixed(2)}px, ${(-(-2) * 3.1).toFixed(2)}px)`);
  });

  it('only shows alive, visible targets and fades them after a loss', () => {
    const { radar, created } = make();
    radar.setPlan(square() as never);
    radar.setVisible(true);
    radar.update(frame({
      nowMs: 10_000,
      targets: [
        { id: 'seen', position: [5, 0, 5] as const, alive: true },
        { id: 'blind', position: [5, 0, 5] as const, alive: true },
        { id: 'dead', position: [5, 0, 5] as const, alive: false },
      ],
      canSee: (t) => t.id !== 'blind',
    }));
    const dots = live(created, 'hud-radar-dot');
    expect(dots).toHaveLength(1);
    expect(dots[0].style.transform).toBe(`translate(${(5 * 3.1).toFixed(1)}px, ${(5 * 3.1).toFixed(1)}px)`);
    expect(dots[0].style.opacity).toBe('1.00');
    // a lost contact keeps its dot, now fading: only 700 of the 1400ms window has passed
    radar.update(frame({ nowMs: 10_500, targets: [{ id: 'seen', position: [5, 0, 5] as const, alive: true }], canSee: () => false }));
    const fading = live(created, 'hud-radar-dot')[0];
    expect(fading.style.opacity).toBe('0.64'); // 500ms into the fade, 200ms look cadence re-looked
    // once the fade window passes without a sight the contact is gone
    radar.update(frame({ nowMs: 11_900, targets: [{ id: 'seen', position: [5, 0, 5] as const, alive: true }], canSee: () => false }));
    expect(live(created, 'hud-radar-dot')).toHaveLength(0);
  });
});

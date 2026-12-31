import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ViewmodelSystem } from '../ViewmodelSystem';

/** the blending state the renderer never shows directly; no models are loaded */
interface Internals {
  action: string;
  hasPose: boolean;
  shown: { pos: Vector3 };
  blend: { pos: { apply(target: Vector3, out: Vector3): Vector3 } };
  channels: Map<string, number>;
  play(action: string, instant?: boolean): void;
  advance(dt: number, fireEvents: boolean): void;
}

function build(): { system: ViewmodelSystem; inner: Internals } {
  const system = new ViewmodelSystem();
  return { system, inner: system as unknown as Internals };
}

const FRAME = 1 / 60;

describe('viewmodel blending', () => {
  it('an attack right after a spinning draw does not spin the knife again', () => {
    const { system, inner } = build();
    system.setKnife('karambit');
    system.equip('knife');
    inner.hasPose = true;
    let spun = 0;
    for (let i = 0; i < 600 && inner.action === 'draw'; i += 1) {
      inner.advance(FRAME, true);
      spun = Math.max(spun, Math.abs(inner.channels.get('spinZ') ?? 0));
    }
    // the draw really does turn the knife, and it is over
    expect(spun).toBeGreaterThan(180);
    expect(inner.action).toBe('idle');

    inner.play('slashA');
    let worst = 0;
    for (let i = 0; i < 30; i += 1) {
      inner.advance(FRAME, true);
      worst = Math.max(worst, Math.abs(inner.channels.get('spinZ') ?? 0));
    }
    expect(worst).toBeLessThan(1);
  });

  it('firing right after a switch does not start from the last item\'s pose', () => {
    const { system, inner } = build();
    inner.hasPose = true;
    system.equip('deagle');
    inner.shown.pos.set(3, 3, 3);
    system.fire();
    expect(inner.blend.pos.apply(new Vector3(), new Vector3()).length()).toBeCloseTo(0);
  });
});

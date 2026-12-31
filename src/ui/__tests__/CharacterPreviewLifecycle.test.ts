import type * as Three from 'three';
import { Group, Object3D } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterHandle } from '../../characters/CharacterFactory';
import { defaultLook } from '../../characters/look';
import { defaultKnifeSelection } from '../../cosmetics/finishes/selection';

const stage = vi.hoisted(() => ({
  renders: 0,
  createCharacter: vi.fn(),
}));

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof Three>();
  class WebGLRenderer {
    domElement = { className: '', remove() {} };
    setPixelRatio() {}
    setSize() {}
    getDrawingBufferSize() {}
    render() {
      stage.renders += 1;
    }
    dispose() {}
  }
  class PMREMGenerator {
    fromScene() {
      return { texture: null, dispose() {} };
    }
    dispose() {}
  }
  return { ...three, WebGLRenderer, PMREMGenerator };
});
vi.mock('three/examples/jsm/environments/RoomEnvironment.js', () => ({
  RoomEnvironment: class {
    dispose() {}
  },
}));
vi.mock('../../characters/CharacterFactory', () => ({ createCharacter: stage.createCharacter }));
// no knife library: the preview falls back to the procedural knife
vi.mock('../../cosmetics/knifeAssets', () => ({
  loadKnifeModel: async () => null,
  isKnifeModel: () => false,
  disposeKnifeModel: () => {},
}));
vi.mock('../../cosmetics/finishes/applyFinish', () => ({ applyKnifeFinish: () => {}, clearKnifeFinish: () => {} }));

import { CharacterPreview } from '../CharacterPreview';

class FakeCharacter {
  readonly root = new Group();
  hand = new Object3D();
  disposed = false;
  readonly updates: number[] = [];

  constructor(private team: string) {
    this.root.add(this.hand);
  }

  get rig() {
    return { rightWeaponHand: this.hand };
  }

  // like the fallback soldier: another team means another body and rig
  setLook(_look: unknown, team: string): void {
    if (team === this.team) return;
    this.team = team;
    this.root.clear();
    this.hand = new Object3D();
    this.root.add(this.hand);
  }

  update(dt: number): void {
    this.updates.push(dt);
  }

  dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
  }
}

const asHandle = (character: FakeCharacter) => character as unknown as CharacterHandle;
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

let now = 0;
let hidden = false;
let frame: (() => void) | null = null;

/** runs the display for `seconds` at `hz` and returns the rendered frames */
function runDisplay(hz: number, seconds: number): number {
  const before = stage.renders;
  const start = now;
  for (let i = 1; i <= Math.round(hz * seconds); i += 1) {
    now = start + (i * 1000) / hz;
    const callback = frame;
    frame = null;
    callback?.();
  }
  return stage.renders - before;
}

beforeEach(() => {
  now = 1000;
  hidden = false;
  frame = null;
  stage.renders = 0;
  stage.createCharacter.mockReset();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('document', {
    get hidden() {
      return hidden;
    },
    createElement: () => ({ getContext: () => null }),
  });
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    frame = null;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function createPreview(): CharacterPreview {
  return new CharacterPreview({
    clientWidth: 400,
    clientHeight: 600,
    appendChild() {},
    // the loading state toggles a class on the mount while the first body loads
    classList: { add() {}, remove() {} },
  } as unknown as HTMLElement);
}

describe('CharacterPreview loading', () => {
  it('disposes a character that finishes loading after the menu is gone', async () => {
    let finish: (character: CharacterHandle) => void = () => {};
    stage.createCharacter.mockReturnValue(new Promise<CharacterHandle>((resolve) => {
      finish = resolve;
    }));
    const preview = createPreview();
    const loading = preview.setModel('terrorist');
    preview.dispose();

    const late = new FakeCharacter('terrorist');
    finish(asHandle(late));
    await loading;
    await settle();

    expect(late.disposed).toBe(true);
    expect(late.root.parent).toBeNull();
  });

  it('keeps the knife in hand when a team change swaps the body', async () => {
    const character = new FakeCharacter('terrorist');
    stage.createCharacter.mockResolvedValue(asHandle(character));
    const preview = createPreview();
    preview.setKnife(defaultKnifeSelection());
    await preview.setModel('terrorist');
    await settle();
    expect(character.hand.children).toHaveLength(1);

    await preview.setLook(defaultLook('counterterrorist'), 'counterterrorist');
    await settle();
    expect(character.hand.children).toHaveLength(1);
  });
});

describe('CharacterPreview frame rate', () => {
  it.each([60, 75, 90, 100, 120, 144, 165, 240])('renders about 60 fps on a %i Hz display', (hz) => {
    createPreview().start();
    const fps = runDisplay(hz, 4) / 4;
    expect(fps).toBeGreaterThan(58);
    expect(fps).toBeLessThan(62);
  });

  it('renders every frame of a display slower than the cap', () => {
    createPreview().start();
    expect(runDisplay(50, 2)).toBe(100);
  });

  it('does not catch up with a burst after the tab was hidden or stalled', async () => {
    const character = new FakeCharacter('terrorist');
    stage.createCharacter.mockResolvedValue(asHandle(character));
    const preview = createPreview();
    await preview.setModel('terrorist');
    preview.start();
    runDisplay(240, 1);

    hidden = true;
    expect(runDisplay(1, 5)).toBe(0);
    hidden = false;
    expect(runDisplay(240, 1)).toBeLessThan(62);

    now += 5000;
    character.updates.length = 0;
    expect(runDisplay(240, 1)).toBeLessThan(62);
    expect(Math.max(...character.updates)).toBeLessThanOrEqual(0.05);
  });
});

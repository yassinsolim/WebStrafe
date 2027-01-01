import { describe, expect, it, vi } from 'vitest';
import type { AudioEngine, SoundHandle } from '../../audio/AudioEngine';
import { attachMenuSounds } from './menuSounds';

/** a fake audio engine that only records play calls */
const engine = () => {
  const played: Array<{ name: string; options?: object }> = [];
  return {
    played,
    play: vi.fn((name: string, options?: object) => { played.push({ name, options }); return null as SoundHandle | null; }),
  } as unknown as AudioEngine & { played: Array<{ name: string; options?: object }>; play: ReturnType<typeof vi.fn> };
};

/** the module guards range inputs with `instanceof HTMLInputElement`; the check needs a constructor global */
const withInputGlobal = (): void => {
  if (typeof globalThis.HTMLInputElement === 'undefined') {
    vi.stubGlobal('HTMLInputElement', StubElement);
  }
};

/** a minimal Element stub that answers closest() itself */
class StubElement {
  readonly dataset: Record<string, string> = {};
  static interactive: StubElement | null = null;
  constructor(public readonly isInteractive: boolean, public readonly tagName = 'BUTTON') {}
  closest(): StubElement | null {
    return StubElement.interactive ?? (this.isInteractive ? this : null);
  }
  get type(): string { return this.dataset.type ?? ''; }
}

/** a range input the module recognises via its own HTMLInputElement global */
class FakeRangeInput {
  type = 'range';
  readonly dataset: Record<string, string> = {};
  closest(): FakeRangeInput | null { return StubElement.interactive as unknown as FakeRangeInput ?? this; }
  contains(target: unknown): boolean { return target === this; }
}

describe('attachMenuSounds', () => {
  const make = () => {
    const listeners = new Map<string, (event: never) => void>();
    const root = {
      addEventListener: (name: string, fn: (event: never) => void) => { listeners.set(name, fn); },
      removeEventListener: (name: string, fn: (event: never) => void) => { if (listeners.get(name) === fn) listeners.delete(name); },
      contains: (target: StubElement) => (root as unknown as { containsSet: Set<StubElement> }).containsSet.has(target),
      containsSet: new Set<StubElement>(),
    };
    return { root, listeners } as unknown as {
      root: HTMLElement & { containsSet: Set<StubElement> };
      listeners: Map<string, (event: PointerEvent & MouseEvent & Event) => void>;
    };
  };

  const allow = (root: HTMLElement & { containsSet: Set<StubElement> }, ...targets: StubElement[]) => {
    root.containsSet = new Set(targets);
  };

  it('plays a hover the first time the pointer lands on an interactive element', () => {
    const audio = engine();
    const { root, listeners } = make();
    attachMenuSounds(root, audio);
    const button = new StubElement(true);
    allow(root, button);
    listeners.get('pointerover')!({ target: button } as unknown as never);
    expect(audio.played.map((p) => p.name)).toEqual(['uiHover']);
    // a second over on the same element stays silent
    listeners.get('pointerover')!({ target: button } as unknown as never);
    expect(audio.played).toHaveLength(1);
  });

  it('a click plays the click sound, or confirm when data-sfx says so', () => {
    const audio = engine();
    const { root, listeners } = make();
    attachMenuSounds(root, audio);
    withInputGlobal(); // the click path passes every target through the input guard
    const plain = new StubElement(true);
    const confirm = new StubElement(true);
    confirm.dataset.sfx = 'confirm';
    allow(root, plain, confirm);
    StubElement.interactive = plain;
    listeners.get('click')!({ target: plain } as unknown as never);
    StubElement.interactive = confirm;
    listeners.get('click')!({ target: confirm } as unknown as never);
    expect(audio.played.map((p) => p.name)).toEqual(['uiClick', 'uiConfirm']);
  });

  it('skips click sounds for elements that opt out and for range inputs', () => {
    const audio = engine();
    const { root, listeners } = make();
    attachMenuSounds(root, audio);
    withInputGlobal(); // the range guard needs a constructor to test against
    const silent = new StubElement(true);
    silent.dataset.sfx = 'none';
    allow(root, silent);
    StubElement.interactive = silent;
    listeners.get('click')!({ target: silent } as unknown as never);
    expect(audio.played).toHaveLength(0); // data-sfx="none" opts out of sounds
  });

  it('a click on a range input is skipped outright', () => {
    const audio = engine();
    const { root, listeners } = make();
    attachMenuSounds(root, audio);
    vi.stubGlobal('HTMLInputElement', FakeRangeInput); // the guard recognises this class
    const slider = new FakeRangeInput();
    allow(root, slider as unknown as StubElement);
    listeners.get('click')!({ target: slider } as unknown as never);
    expect(audio.played).toHaveLength(0); // no full-volume click for a slider
  });

  it('range inputs tick quietly on change, not with a full-volume click', () => {
    const audio = engine();
    const { root, listeners } = make();
    attachMenuSounds(root, audio);
    vi.stubGlobal('HTMLInputElement', FakeRangeInput);
    const slider = new FakeRangeInput();
    allow(root, slider as unknown as StubElement);
    listeners.get('change')!({ target: slider } as unknown as never);
    expect(audio.played).toEqual([{ name: 'uiClick', options: { volume: 0.6 } }]);
  });

  it('a click on a range input is skipped outright', () => {
    const audio = engine();
    const { root, listeners } = make();
    attachMenuSounds(root, audio);
    vi.stubGlobal('HTMLInputElement', FakeRangeInput);
    const slider = new FakeRangeInput();
    allow(root, slider as unknown as StubElement);
    listeners.get('click')!({ target: slider } as unknown as never);
    expect(audio.played).toHaveLength(0); // no full-volume click for a slider
  });

  it('the detach removes every listener', () => {
    const audio = engine();
    const { root, listeners } = make();
    const detach = attachMenuSounds(root, audio);
    expect(listeners.size).toBe(3);
    detach();
    expect(listeners.size).toBe(0);
  });
});

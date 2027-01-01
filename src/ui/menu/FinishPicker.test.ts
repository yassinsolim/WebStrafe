import type * as Three from 'three';
import { Group } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnifeId } from '../../combat/knives';
import type { KnifeFinishSelection } from '../../cosmetics/finishes/catalog';
import { FinishPicker } from './FinishPicker';

// the picker builds a KnifeInspectPreview and queues real swatch canvases;
// both are stubbed so the test only sees the picker's own DOM
const stage = vi.hoisted(() => ({
  previews: [] as Array<{ id: string; selection: KnifeFinishSelection }>,
  swatchJobs: [] as Array<{ finishId: string; target: unknown }>,
}));

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof Three>();
  return { ...three, WebGLRenderer: class {}, PMREMGenerator: class {} };
});
vi.mock('three/examples/jsm/environments/RoomEnvironment.js', () => ({
  RoomEnvironment: class {},
}));
vi.mock('../../cosmetics/knifeAssets', () => ({
  loadKnifeModel: async () => null,
  isKnifeModel: () => false,
  disposeKnifeModel: () => {},
}));
vi.mock('../../cosmetics/ProceduralKnife', () => ({
  buildProceduralKnife: () => new Group(),
  disposeProceduralKnife: () => {},
}));
vi.mock('../../cosmetics/finishes/applyFinish', () => ({
  applyKnifeFinish: () => {},
  clearKnifeFinish: () => {},
}));
vi.mock('./KnifeInspectPreview', () => ({
  KnifeInspectPreview: class {
    canvas = document.createElement('div');
    constructor(id: KnifeId, selection: KnifeFinishSelection) {
      stage.previews.push({ id, selection: { ...selection } });
    }
    setKnife(id: KnifeId): void {
      stage.previews.push({ id, selection: { finishId: 'vanilla', wear: 0, seed: 0 } });
    }
    setFinish(selection: KnifeFinishSelection): void {
      stage.previews.push({ id: 'finish', selection: { ...selection } });
    }
    setActive() {}
    queueSwatch(selection: KnifeFinishSelection, target: HTMLCanvasElement): void {
      stage.swatchJobs.push({ finishId: selection.finishId, target });
    }
    dispose() {}
  },
}));

interface El {
  className: string;
  children: object[];
  textContent: string;
  style: { setProperty: (name: string, value: string) => void };
  dataset: Record<string, string>;
  attributes: Map<string, string>;
  listeners: Map<string, Array<(event: unknown) => void>>;
  toggled: string[];
  hidden: boolean;
  disabled: boolean;
  type: string;
  title: string;
  value: string;
  min: string;
  max: string;
  step: string;
  append(...nodes: object[]): void;
  appendChild(node: object): void;
  replaceChildren(...nodes: object[]): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
  setAttribute(name: string, value: string): void;
  classList: { toggle(name: string, on: boolean): void };
  dispatch(type: string, event?: object): void;
}

class El implements Omit<El, 'style' | 'classList'> {
  className = '';
  children: object[] = [];
  textContent = '';
  style = { setProperty: (_name: string, _value: string) => {} };
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(event: unknown) => void>>();
  toggled: string[] = [];
  hidden = false;
  disabled = false;
  type = '';
  title = '';
  value = '';
  min = '';
  max = '';
  step = '';
  append(...nodes: object[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: object): void {
    this.children.push(node);
  }
  replaceChildren(...nodes: object[]): void {
    this.children = nodes;
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener() {}
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  classList = {
    toggle: (name: string, on: boolean) => {
      this.toggled.push(on ? name : `!${name}`);
    },
  };
  dispatch(type: string, event: object = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const asEl = (node: unknown): El => node as El;
/** every element in the tree, deepest first; `node` itself included */
const walk = (node: unknown): El[] => {
  const el = asEl(node);
  return [el, ...el.children.flatMap(walk)];
};
const swatchFor = (el: El, id: string): El =>
  walk(el).find((b) => b.dataset.finish === id) as El;
const byAriaLabel = (el: El, label: string): El =>
  walk(el).find((c) => c.attributes.get('aria-label') === label) as El;
const fire = (node: El, type: string, event: object = {}): void => {
  node.dispatch(type, event);
};

beforeEach(() => {
  stage.previews = [];
  stage.swatchJobs = [];
  vi.stubGlobal('document', {
    createElement: () => new El(),
    createElementNS: () => new El(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    hidden: false,
    visibilityState: 'visible',
    activeElement: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FinishPicker', () => {
  it('builds the panel, queues a swatch per finish, and marks the default selection', () => {
    const onChange = vi.fn();
    const picker = new FinishPicker({ onChange });
    const el = asEl(picker.element);
    expect(el.className).toBe('set-group finish-panel');
    // one swatch per KNIFE_FINISHES entry, each with a queued preview job
    const swatches = walk(el).filter((c) => c.dataset.finish !== undefined);
    expect(swatches.length).toBeGreaterThan(0);
    expect(stage.swatchJobs.length).toBe(swatches.length);
    // vanilla starts selected, everything else not
    const vanilla = swatchFor(el, 'vanilla');
    expect(vanilla.toggled.at(-1)).toBe('is-selected');
    expect(vanilla.attributes.get('aria-pressed')).toBe('true');
    const fade = swatchFor(el, 'fade');
    expect(fade.toggled.at(-1)).toBe('!is-selected');
    // the preview was constructed with the default selection
    expect(stage.previews[0]?.selection.finishId).toBe('vanilla');
  });

  it('clicking a swatch commits that finish and reports the change', () => {
    const onChange = vi.fn();
    const picker = new FinishPicker({ onChange });
    const el = asEl(picker.element);
    fire(swatchFor(el, 'fade'), 'click');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toMatchObject({ finishId: 'fade' });
    // the live preview got the same finish
    const finishCalls = stage.previews.filter((p) => p.id === 'finish');
    expect(finishCalls.at(-1)?.selection.finishId).toBe('fade');
  });

  it('clicking the already selected finish commits nothing', () => {
    const onChange = vi.fn();
    const picker = new FinishPicker({ onChange });
    const el = asEl(picker.element);
    fire(swatchFor(el, 'vanilla'), 'click');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('the wear slider commits a clamped wear value', () => {
    const onChange = vi.fn();
    const picker = new FinishPicker({ onChange });
    picker.setSelection({ finishId: 'fade', wear: 0.2, seed: 3 });
    const slider = byAriaLabel(asEl(picker.element), 'Wear');
    slider.value = '0.15';
    fire(slider, 'input');
    expect(onChange).toHaveBeenCalledTimes(1);
    const reported = onChange.mock.calls[0][0] as KnifeFinishSelection;
    expect(reported.finishId).toBe('fade');
    expect(reported.wear).toBeGreaterThanOrEqual(0);
    expect(reported.wear).toBeLessThanOrEqual(1);
  });

  it('the random pattern button commits a seed inside the allowed range', () => {
    const onChange = vi.fn();
    const picker = new FinishPicker({ onChange });
    picker.setSelection({ finishId: 'case_hardened', wear: 0.1, seed: 0 });
    const random = byAriaLabel(asEl(picker.element), 'Randomize pattern');
    fire(random, 'click');
    expect(onChange).toHaveBeenCalledTimes(1);
    const reported = onChange.mock.calls[0][0] as KnifeFinishSelection;
    expect(reported.seed).toBeGreaterThanOrEqual(0);
    expect(reported.seed).toBeLessThanOrEqual(999);
  });

  it('vanilla hides the wear and seed rows', () => {
    const onChange = vi.fn();
    const picker = new FinishPicker({ onChange });
    picker.setSelection({ finishId: 'vanilla', wear: 0, seed: 0 });
    const el = asEl(picker.element);
    const wearRow = el.children.find((c) => asEl(c).className.includes('finish-wear-row')) as El;
    const seedRow = el.children.find((c) => asEl(c).className.includes('finish-seed-row')) as El;
    expect(wearRow.hidden).toBe(true);
    expect(seedRow.hidden).toBe(true);
  });

  it('setSelection reflects the stored finish without firing the callback', () => {
    const onChange = vi.fn();
    const picker = new FinishPicker({ onChange });
    picker.setSelection({ finishId: 'marble_fade', wear: 0.05, seed: 8 });
    expect(onChange).not.toHaveBeenCalled();
    expect(picker.getSelection().finishId).toBe('marble_fade');
    // the caption names the finish
    const name = walk(asEl(picker.element)).find((c) => c.className === 'finish-inspect-name') as El;
    expect(name.textContent).toBe('Marble Fade');
  });
});

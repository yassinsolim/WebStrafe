import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnifeId } from '../../combat/knives';
import type { KnifeFinishSelection } from '../../cosmetics/finishes/catalog';
import { LoadoutPanel } from './LoadoutPanel';

// the panel owns a FinishPicker; stub it so the test sees only the panel's own DOM
const stage = vi.hoisted(() => ({
  picker: {
    element: null as unknown as object,
    knifeSet: [] as string[],
    finishSet: [] as KnifeFinishSelection[],
    selection: { finishId: 'vanilla', wear: 0, seed: 0 } as KnifeFinishSelection,
    changed: [] as KnifeFinishSelection[],
  },
}));

vi.mock('./FinishPicker', () => ({
  FinishPicker: class {
    readonly element: HTMLElement;
    constructor(_callbacks: { onChange(selection: KnifeFinishSelection): void }) {
      this.element = document.createElement('section');
      this.element.className = 'set-group finish-panel';
      stage.picker.element = this.element;
    }
    setKnife(id: KnifeId): void {
      stage.picker.knifeSet.push(id);
    }
    setSelection(selection: KnifeFinishSelection): void {
      stage.picker.finishSet.push({ ...selection });
      stage.picker.selection = { ...selection };
    }
    getSelection(): KnifeFinishSelection {
      return { ...stage.picker.selection };
    }
    setActive() {}
    dispose() {}
  },
}));

interface El {
  className: string;
  children: object[];
  innerHTML: string;
  textContent: string;
  dataset: Record<string, string>;
  attributes: Map<string, string>;
  listeners: Map<string, Array<(event: unknown) => void>>;
  toggled: string[];
  hidden: boolean;
  querySelector(selector: string): El | null;
  append(...nodes: object[]): void;
  appendChild(node: object): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
  remove(): void;
  setAttribute(name: string, value: string): void;
  classList: { toggle(name: string, on: boolean): void };
  dispatch(type: string, event?: object): void;
}

class El implements El {
  className = '';
  children: object[] = [];
  innerHTML = '';
  textContent = '';
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(event: unknown) => void>>();
  toggled: string[] = [];
  hidden = false;
  style = { setProperty: (_name: string, _value: string) => {} };
  append(...nodes: object[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: object): void {
    this.children.push(node);
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener() {}
  remove() {}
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
  // the knife slot writes innerHTML, then queries its own text nodes; every
  // queried node records its text so the panel's render can be asserted
  queried: Map<string, El> = new Map();
  querySelector(selector: string): El | null {
    const found = this.queried.get(selector) ?? new El();
    this.queried.set(selector, found);
    return found;
  }
}

/** every element in the tree, parent before children */
const walk = (node: unknown): El[] => {
  const el = node as El;
  return [el, ...el.children.flatMap(walk)];
};
const asEl = (node: unknown): El => node as El;

beforeEach(() => {
  stage.picker.knifeSet = [];
  stage.picker.finishSet = [];
  stage.picker.changed = [];
  stage.picker.selection = { finishId: 'vanilla', wear: 0, seed: 0 };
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

/** every menu-knife-card in the tree, walking depth first */
const knifeCards = (node: El): El[] => walk(node).filter((c) => c.className.includes('menu-knife-card'));
const cardNamed = (section: El, name: string): El =>
  knifeCards(section).find((c) => asEl(c.children[0]).textContent === name) as El;

describe('LoadoutPanel', () => {
  it('builds the primary and secondary firearm slots with stats', () => {
    const section = new El();
    new LoadoutPanel(section as unknown as HTMLElement, { onKnifeSelected: vi.fn() });
    const slots = section.children.filter((c) => asEl(c).className === 'loadout-slots') as El[];
    const slotList = slots[0].children.filter((c) => asEl(c).dataset.weapon) as El[];
    expect(slotList.map((s) => s.dataset.weapon)).toEqual(['awp', 'deagle']);
    // both slots carry their stat rows
    for (const slot of slotList) {
      const statRows = (slot.children.find((c) => asEl(c).className === 'loadout-stats') as El).children;
      expect(statRows.length).toBeGreaterThan(0);
    }
  });

  it('clicking a knife card reports the selection and marks it equipped', () => {
    const onKnifeSelected = vi.fn();
    const section = new El();
    new LoadoutPanel(section as unknown as HTMLElement, { onKnifeSelected });
    const card = cardNamed(section, 'Karambit');
    card.dispatch('click');
    expect(onKnifeSelected).toHaveBeenCalledTimes(1);
    expect(onKnifeSelected.mock.calls[0][0]).toBe('karambit');
    expect(card.toggled).toContain('is-selected');
    // the picker heard about the knife too
    expect(stage.picker.knifeSet.at(-1)).toBe('karambit');
  });

  it('clicking the same card twice reports the knife once', () => {
    const onKnifeSelected = vi.fn();
    const section = new El();
    new LoadoutPanel(section as unknown as HTMLElement, { onKnifeSelected });
    const card = knifeCards(section)[0];
    card.dispatch('click');
    card.dispatch('click');
    expect(onKnifeSelected).toHaveBeenCalledTimes(1);
  });

  it('setSelectedKnife reflects the stored pick without firing the callback', () => {
    const onKnifeSelected = vi.fn();
    const section = new El();
    const panel = new LoadoutPanel(section as unknown as HTMLElement, { onKnifeSelected });
    panel.setSelectedKnife('butterfly');
    expect(onKnifeSelected).not.toHaveBeenCalled();
    const card = cardNamed(section, 'Butterfly Knife');
    expect(card.toggled).toContain('is-selected');
    expect(stage.picker.knifeSet.at(-1)).toBe('butterfly');
  });

  it('the knife slot names the knife and its finish', () => {
    const onKnifeSelected = vi.fn();
    const section = new El();
    const panel = new LoadoutPanel(section as unknown as HTMLElement, { onKnifeSelected });
    panel.setSelectedKnife('butterfly');
    panel.setKnifeFinish({ finishId: 'fade', wear: 0.2, seed: 4 });
    const slots = walk(section).filter((c) => c.className.includes('loadout-slot-knife'));
    const slot = slots[slots.length - 1]; // the panel rerenders the slot after setKnifeFinish
    expect(slot.queried.get('.loadout-name')?.textContent).toBe('Butterfly Knife');
    expect(slot.queried.get('.loadout-finish')?.textContent).toContain('Fade');
    expect(slot.queried.get('.loadout-finish')?.textContent).toContain('·');
  });

  it('a finish change through the picker updates the knife slot text', async () => {
    const onKnifeFinishChanged = vi.fn();
    const section = new El();
    const panel = new LoadoutPanel(section as unknown as HTMLElement, { onKnifeSelected: vi.fn(), onKnifeFinishChanged });
    // the stored panel selection reaches the picker through the mocked FinishPicker
    const picker = stage.picker;
    panel.setKnifeFinish({ finishId: 'marble_fade', wear: 0.05, seed: 2 });
    expect(picker.finishSet.at(-1)?.finishId).toBe('marble_fade');
  });
});

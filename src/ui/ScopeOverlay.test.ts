import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScopeOverlay } from './ScopeOverlay';

/** element stub recording classList and children, like the other hud stubs */
class El {
  className = '';
  readonly children: El[] = [];
  readonly classes = new Set<string>();
  id = '';
  textContent = '';
  style: Record<string, string> = {};
  appendChild(node: El): void { this.children.push(node); }
  remove(): void { this.removed = true; }
  removed = false;
  setAttribute(_name: string, value: string): void { this.attrs.set(_name, value); }
  readonly attrs = new Map<string, string>();
  classList = {
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name); else this.classes.delete(name);
      return on;
    },
  };
}

describe('ScopeOverlay', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: () => new El(),
      getElementById: () => null,
      head: { appendChild: vi.fn() },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const make = () => {
    const container = new El();
    const overlay = new ScopeOverlay(container as unknown as HTMLElement);
    return {
      overlay,
      root: (overlay as unknown as { root: El }).root,
      container,
    };
  };

  it('builds a lens with lines, posts, and ticks inside the root', () => {
    const { root, container } = make();
    expect(root.className).toBe('ws-scope');
    expect(root.children).toHaveLength(1); // the lens
    const lens = root.children[0];
    expect(lens.className).toBe('ws-scope-lens');
    // three posts plus two lines plus three ticks (offsets >0 only on the vertical axis)
    const classes = lens.children.map((c) => c.className);
    expect(classes.filter((c) => c === 'ws-scope-line is-h')).toHaveLength(1);
    expect(classes.filter((c) => c === 'ws-scope-line is-v')).toHaveLength(1);
    expect(classes.filter((c) => c.startsWith('ws-scope-post'))).toHaveLength(3);
    // ticks: horizontal for every offset, vertical only for the positive ones
    expect(classes.filter((c) => c === 'ws-scope-tick is-h')).toHaveLength(4);
    expect(classes.filter((c) => c === 'ws-scope-tick is-v')).toHaveLength(2);
    expect(container.children).toContain(root);
  });

  it('starts hidden, toggles with setVisible, and does nothing when unchanged', () => {
    const { overlay, root } = make();
    expect(root.classes.has('is-visible')).toBe(false);
    overlay.setVisible(true);
    expect(root.classes.has('is-visible')).toBe(true);
    overlay.setVisible(true); // no-op
    expect(root.classes.has('is-visible')).toBe(true);
    overlay.setVisible(false);
    expect(root.classes.has('is-visible')).toBe(false);
  });

  it('marks zoom level 2 and keeps the mark until the level changes', () => {
    const { overlay, root } = make();
    overlay.setZoomLevel(2);
    expect(root.classes.has('is-zoom-2')).toBe(true);
    overlay.setZoomLevel(2); // no-op
    expect(root.classes.has('is-zoom-2')).toBe(true);
    overlay.setZoomLevel(1);
    expect(root.classes.has('is-zoom-2')).toBe(false);
  });

  it('dispose removes the overlay from the container', () => {
    const { overlay, root } = make();
    root.removed = false;
    overlay.dispose();
    expect(root.removed).toBe(true);
  });

  it('injects the style sheet once and skips it after that', () => {
    const headAppend = vi.fn();
    vi.stubGlobal('document', {
      createElement: () => new El(),
      getElementById: () => null,
      head: { appendChild: headAppend },
    });
    const container = new El();
    new ScopeOverlay(container as unknown as HTMLElement);
    expect(headAppend).toHaveBeenCalledTimes(1);
    // a second overlay sees the style id already present
    vi.stubGlobal('document', {
      createElement: () => new El(),
      getElementById: () => ({ id: 'ws-scope-style' }),
      head: { appendChild: headAppend },
    });
    new ScopeOverlay(new El() as unknown as HTMLElement);
    expect(headAppend).toHaveBeenCalledTimes(1); // not again
  });
});

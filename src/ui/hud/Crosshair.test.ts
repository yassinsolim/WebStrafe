import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Crosshair } from './Crosshair';
import type { CrosshairSettings } from '../SettingsStore';

/** element stub with a classList and a real-style-like object Crosshair writes */
class El {
  removed = false;
  className = '';
  dataset: Record<string, string> = {};
  /** every style write, custom properties included, lands in this map */
  readonly styleStore = new Map<string, string>();
  style: {
    display: string; width: string; height: string; transform: string; borderWidth: string;
    setProperty(name: string, value: string): void;
  };
  readonly children: El[] = [];
  readonly classes = new Set<string>();
  append(...nodes: El[]): void { this.children.push(...nodes); }
  appendChild(node: El): void { this.children.push(node); }
  remove(): void { this.removed = true; }
  setAttribute(_name: string): void { /* aria-hidden */ }
  classList = {
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name); else this.classes.delete(name);
      return on;
    },
  };
  constructor() {
    const store = this.styleStore;
    this.style = {
      get display() { return store.get('display') ?? ''; },
      set display(v: string) { store.set('display', v); },
      get width() { return store.get('width') ?? ''; },
      set width(v: string) { store.set('width', v); },
      get height() { return store.get('height') ?? ''; },
      set height(v: string) { store.set('height', v); },
      get transform() { return store.get('transform') ?? ''; },
      set transform(v: string) { store.set('transform', v); },
      get borderWidth() { return store.get('borderWidth') ?? ''; },
      set borderWidth(v: string) { store.set('borderWidth', v); },
      setProperty: (name: string, value: string) => { store.set(name, value); },
    };
  }
}

const stubWindow = () => vi.stubGlobal('window', {
  innerWidth: 1280, innerHeight: 720,
  devicePixelRatio: 2,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
});

describe('Crosshair', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { createElement: () => new El() });
    stubWindow();
  });
  afterEach(() => vi.unstubAllGlobals());

  const make = (preview = false) => {
    const parent = new El();
    const crosshair = new Crosshair(parent as unknown as HTMLElement, { preview });
    return {
      crosshair,
      root: (crosshair as unknown as { root: El }).root,
      dot: (crosshair as unknown as { dot: El }).dot,
      circle: (crosshair as unknown as { circle: El }).circle,
      arms: (crosshair as unknown as { arms: El[] }).arms,
    };
  };

  const settings = (over: Partial<CrosshairSettings> = {}): CrosshairSettings => ({
    style: 'classic', size: 5, gap: 2, thickness: 1.5, color: '#4dff94',
    outline: true, outlineThickness: 1, dot: false, tStyle: false, alpha: 1,
    dynamicSpread: true, ...over,
  });

  it('styles settings onto the root and re-renders on apply', () => {
    const { crosshair, root } = make();
    crosshair.applySettings(settings({ color: '#ff0044', alpha: 0.5, outline: false }));
    expect(root.styleStore.get('--xh-color')).toBe('#ff0044');
    expect(root.styleStore.get('--xh-alpha')).toBe('0.5');
    expect(root.classes.has('has-outline')).toBe(false);
    expect(root.dataset.style).toBe('classic');
    expect(crosshair.getSettings()).toEqual(settings({ color: '#ff0044', alpha: 0.5, outline: false }));
  });

  it('keeps its own copy of the settings', () => {
    const { crosshair } = make();
    const original = settings({ size: 9 });
    crosshair.applySettings(original);
    original.size = 30;
    expect(crosshair.getSettings().size).toBe(9);
  });

  it('spreads the arms with the weapon inaccuracy in pixels', () => {
    const { crosshair, arms } = make();
    crosshair.applySettings(settings({ dynamicSpread: true }));
    crosshair.setSpread(0.3);
    // scale 0.75, dpr 2: the arm thickness rounds to 1px and the gap widens
    // observed geometry at 720px/dpr2: top arm w=1, right arm x = 95px
    expect(arms[0].style.width).toBe('1px');
    expect(arms[1].style.transform).toBe('translate(95px, -0.5px)');
  });

  it('marks the spread so a zero inaccuracy collapses onto the classic layout', () => {
    const { crosshair, arms } = make();
    crosshair.applySettings(settings({ dynamicSpread: true }));
    crosshair.setSpread(0.3);
    crosshair.setSpread(0);
    // right arm sits just past the centre at gap * scale, snapped to dpr 2
    expect(arms[1].style.transform).toBe('translate(1.5px, -0.5px)');
    expect(Number(arms[1].style.width.replace('px', ''))).toBe(4); // 5 * 0.75 snapped
  });

  it('hides the circle for the classic style and shows it for circle-dot', () => {
    const { crosshair, circle, dot } = make();
    crosshair.applySettings(settings({ style: 'classic' }));
    expect(circle.style.display).toBe('none');
    crosshair.applySettings(settings({ style: 'circle-dot' }));
    expect(circle.style.display).toBe('block');
    expect(circle.style.width.endsWith('px')).toBe(true);
    expect(Number(circle.style.width.replace('px', ''))).toBeGreaterThan(0);
    expect(dot.style.display).toBe('block');
  });

  it('renders only the top bar for the t-style', () => {
    const { crosshair, arms } = make();
    crosshair.applySettings(settings({ style: 'classic', tStyle: true, dynamicSpread: false }));
    const placed = arms.filter((arm) => arm.style.display !== 'none');
    expect(placed).toHaveLength(3);
    expect(Number(placed[0].style.height.replace('px', ''))).toBeGreaterThan(0);
  });

  it('resizes with the window while non-preview and cleans up on dispose', () => {
    const { crosshair, root } = make(false);
    expect(window.addEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    root.removed = false;
    crosshair.dispose();
    expect(root.removed).toBe(true);
    expect(window.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
  });

  it('suppression toggles the class without touching layout', () => {
    const { crosshair, root } = make();
    crosshair.setSuppressed(true);
    expect(root.classes.has('is-suppressed')).toBe(true);
    crosshair.setSuppressed(false);
    expect(root.classes.has('is-suppressed')).toBe(false);
  });

  it('the preview skips the resize listener and renders immediately', () => {
    const { crosshair, root } = make(true);
    expect(window.addEventListener).not.toHaveBeenCalled();
    crosshair.applySettings(settings({ color: '#123456' }));
    expect(root.styleStore.get('--xh-color')).toBe('#123456');
  });
});

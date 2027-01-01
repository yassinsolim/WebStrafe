import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createIcon, iconAspect, iconMarkup, weaponIcon, type IconName } from './icons';

const ICON_NAMES: IconName[] = [
  'awp', 'deagle', 'knife', 'katana', 'headshot', 'health', 'ammo', 'skull',
  'speed', 'ping', 'infinity', 'crown', 'players', 'timer',
];

beforeEach(() => {
  // createIcon needs a DOM template; node keeps a minimal document shim away,
  // so this stubs just the template factory
  const template = { content: { firstElementChild: { dataset: {} } as unknown as SVGSVGElement } };
  vi.stubGlobal('document', { createElement: () => template });
});

describe('iconMarkup', () => {
  it('renders every named icon as an svg with the right viewBox and currentColor fill', () => {
    for (const name of ICON_NAMES) {
      const svg = iconMarkup(name);
      expect(svg).toContain(`viewBox="0 0 `);
      expect(svg).toContain('fill="currentColor"');
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).toContain('focusable="false"');
      expect(svg).not.toContain('undefined');
    }
  });

  it('adds a class attribute only when one is given', () => {
    expect(iconMarkup('crown', 'big')).toContain('class="big"');
    expect(iconMarkup('crown')).not.toContain('<svg class');
  });

  it('keeps every path coordinate inside the declared viewBox (arc params aside)', () => {
    for (const name of ICON_NAMES) {
      const svg = iconMarkup(name);
      const [, , w, h] = svg.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number);
      for (const num of svg.match(/-?\d+\.?\d*/g) ?? []) {
        const n = Number(num);
        expect(Number.isFinite(n), `${name}: ${num}`).toBe(true);
        // arcs may sweep a couple of units past the box (radii, deltas);
        // everything else must stay inside
        expect(Math.abs(n), `${name}: ${num}`).toBeLessThanOrEqual(Math.max(w, h) + 4);
      }
    }
  });
});

describe('weaponIcon', () => {
  it('maps the network weapon ids and falls back to the knife for anything else', () => {
    expect(weaponIcon('awp')).toBe('awp');
    expect(weaponIcon('deagle')).toBe('deagle');
    expect(weaponIcon('katana')).toBe('katana');
    expect(weaponIcon('knife')).toBe('knife');
    expect(weaponIcon('molotov')).toBe('knife');
    expect(weaponIcon('')).toBe('knife');
  });
});

describe('iconAspect', () => {
  it('returns width over height of the viewBox for every icon', () => {
    expect(iconAspect('awp')).toBeCloseTo(4); // 120x30
    expect(iconAspect('deagle')).toBeCloseTo(64 / 30);
    expect(iconAspect('knife')).toBeCloseTo(64 / 24);
    expect(iconAspect('headshot')).toBe(1);
    expect(iconAspect('ammo')).toBeCloseTo(0.5); // 12x24
    expect(iconAspect('crown')).toBeCloseTo(24 / 20);
  });
});

describe('createIcon', () => {
  it('parses the markup through a template and hands back the svg element', () => {
    const makeTemplate = () => ({
      content: { firstElementChild: null as unknown },
      // innerHTML assignment is what createIcon uses; record what was set
      set innerHTML(markup: string) { this.content.firstElementChild = { markup } as unknown; },
      get innerHTML() { return ''; },
    });
    vi.stubGlobal('document', { createElement: makeTemplate });
    const el = createIcon('skull', 'w-4');
    expect((el as unknown as { markup?: string }).markup).toContain('class="w-4"');
    expect((el as unknown as { markup?: string }).markup).toContain('viewBox="0 0 24 24"');
  });
});

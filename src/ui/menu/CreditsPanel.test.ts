import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapManifestEntry } from '../../world/types';
import { CreditsPanel } from './CreditsPanel';

/** an element stub like the hud ones: records classes, children, text */
class El {
  className = '';
  readonly children: El[] = [];
  textContent = '';
  innerHTML = '';
  href = '';
  target = '';
  rel = '';
  removed = false;
  appendChild<T extends El>(node: T): T {
    this.children.push(node);
    return node;
  }
  append(...nodes: El[]): void { this.children.push(...nodes); }
  replaceChildren(): void { this.children.length = 0; }
  remove(): void { this.removed = true; }
}

afterEach(() => vi.unstubAllGlobals());

describe('CreditsPanel', () => {
  it('renders the intro and one group per category with its label', () => {
    const section = new El();
    vi.stubGlobal('document', { createElement: (tag: string) => new El() });
    new CreditsPanel(section as unknown as HTMLElement);
    const [intro, list] = section.children;
    expect(intro.className).toBe('menu-section-hint');
    expect(intro.textContent).toContain('No Valve or Counter-Strike assets');
    expect(list.className).toBe('credits-list');
    const groups = list.children;
    expect(groups.length).toBeGreaterThan(0);
    // the group headings use the shared category label
    for (const group of groups) {
      const title = group.children[0];
      expect(title.className).toBe('set-group-title');
      expect(title.textContent.length).toBeGreaterThan(0);
    }
  });

  it('each entry shows its title, author, and licence, linking only when a URL is given', () => {
    const section = new El();
    vi.stubGlobal('document', { createElement: (tag: string) => new El() });
    new CreditsPanel(section as unknown as HTMLElement);
    const list = section.children[1];
    const entry = list.children[0].children[1]; // first entry below the heading
    const head = entry.children[0];
    expect(head.className).toBe('credit-head');
    const title = head.children[0];
    expect(title.className).toBe('credit-title');
    expect(title.textContent.length).toBeGreaterThan(0);
    expect(head.children[1].textContent).toContain('by ');
    const license = entry.children[1];
    expect(license.className).toBe('credit-license');
    // the registry ships a source for every entry: it renders as a link
    expect(license.href).toMatch(/^https?:/);
    expect(license.rel).toBe('noopener noreferrer');
  });

  it('adds a manifest map with an author, and skips webstrafe-made ones', () => {
    const section = new El();
    vi.stubGlobal('document', { createElement: (tag: string) => new El() });
    const panel = new CreditsPanel(section as unknown as HTMLElement);
    const list = section.children[1];
    // the maps category renders first and lists every credited registry map
    const before = list.children[0].children.length - 1; // minus the heading
    const maps: MapManifestEntry[] = [
      {
        id: 'neon_rush', name: 'Neon Rush', author: 'Some Mapper', source: 'https://example.com/map',
        license: 'CC-BY', scenePath: 'a.glb', metaPath: 'a.json',
      },
      {
        id: 'ws_made', name: 'WebStrafe Original', author: 'WebStrafe Team', source: 'repo',
        license: 'MIT', scenePath: 'b.glb', metaPath: 'b.json',
      },
      {
        id: 'no_author', name: 'Anonymous', author: '', source: 'x',
        license: 'MIT', scenePath: 'c.glb', metaPath: 'c.json',
      },
    ];
    vi.stubGlobal('document', { createElement: (tag: string) => new El() });
    panel.setMaps(maps);
    vi.unstubAllGlobals();
    const mapsGroup = list.children[0];
    const after = mapsGroup.children.length - 1;
    expect(after).toBe(before + 1); // only the credited manifest map joins
    const added = mapsGroup.children[after];
    expect(added.children[0].children[0].textContent).toBe('Neon Rush');
    // the https source renders as the title's link, the bare 'x' one stays notes-only
    expect(added.children[0].children[0].href).toBe('https://example.com/map');
  });
});

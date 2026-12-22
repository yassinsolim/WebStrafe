import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapManifestEntry } from '../../world/types';
import { PlayPanel } from '../menu/PlayPanel';
import { FakeElement, asElement, fakeDocument, stubFakeDom } from './fakeDom';

const map = (id: string): MapManifestEntry => ({ id, name: id, author: 'a', license: 'l' }) as MapManifestEntry;

beforeEach(stubFakeDom);
afterEach(() => vi.unstubAllGlobals());

describe('PlayPanel mode filters', () => {
  it('keeps the keyboard focus on the pressed filter and moves the selection into it', () => {
    const section = new FakeElement('section');
    const onSelect = vi.fn();
    const panel = new PlayPanel(asElement(section), { onSelect, onPlay: vi.fn() });
    panel.setMaps([map('surf_one'), map('bhop_one')], 'surf_one');

    const bhop = section.button('Bhop');
    bhop.focus();
    bhop.click();

    expect(fakeDocument.activeElement).toBe(bhop);
    expect(section.contains(bhop)).toBe(true);
    expect(bhop.getAttribute('aria-pressed')).toBe('true');
    expect(section.button('All').getAttribute('aria-pressed')).toBe('false');
    expect(section.button('Combat').disabled).toBe(true);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('bhop_one');
    expect(section.querySelectorAll('.menu-map-card').map((card) => card.dataset.mapId)).toEqual(['bhop_one']);
  });
});

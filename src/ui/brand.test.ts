import { describe, it, expect } from 'vitest';
import { brandMarkMarkup, wordmarkMarkup, MARK_BADGE, MARK_ZIGZAG, MARK_SLANT } from './brand';

describe('brand markup', () => {
  it('the mark is an svg with a unique gradient id every call', () => {
    const first = brandMarkMarkup();
    const second = brandMarkMarkup();
    expect(first).toContain('<svg');
    const ids = first.match(/ws-mark-grad-(\d+)/g) ?? [];
    expect(ids).toHaveLength(2); // def + fill reference
    // the two gradients must not collide inside the same document
    const idIn = (first.match(/url\(#(ws-mark-grad-\d+)\)/) ?? [])[1];
    const idOut = (second.match(/url\(#(ws-mark-grad-\d+)\)/) ?? [])[1];
    expect(idIn).not.toBe(idOut);
  });

  it('the solid variant skips the gradient and uses currentColor', () => {
    const solid = brandMarkMarkup('mark mark--small', { solid: true });
    expect(solid).toContain('currentColor');
    expect(solid).toContain('mark mark--small');
    expect(solid).not.toContain('<defs>');
  });

  it('the wordmark pairs the mark with WEBSTRAFE lettering', () => {
    const markup = wordmarkMarkup('brand');
    expect(markup).toContain('ws-mark');
    expect(markup).toContain('WEB');
    expect(markup).toContain('STRAFE');
  });

  it('the badge path and the zig-zag fit inside the 64x64 viewBox', () => {
    expect(MARK_BADGE).toMatch(/M4 4H60V60/);
    // every coordinate the zig-zag uses stays in the badge
    const coords = MARK_ZIGZAG.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    for (const value of coords) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(64);
    }
    // the lean is the -8 degree slant shared with the lettering
    expect(MARK_SLANT).toBe('matrix(1 0 -0.1405 1 2.1 0)');
  });
});

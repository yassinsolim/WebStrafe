import { describe, expect, it } from 'vitest';
import type { KnifeShape } from '../../combat/knives';
import { createKnifeMaterials, isDarkFinish } from './materials';

const shape = (over: Partial<KnifeShape> = {}): KnifeShape =>
  ({
    profile: 'drop_point',
    bladeLength: 0.1,
    bladeHeight: 0.03,
    bladeColor: 0xb8bec8,
    guard: 'none',
    handle: 'scales',
    handleLength: 0.1,
    handleColor: 0x30343a,
    accentColor: 0x2a2e34,
    tipRatio: 0.4,
    bladeCurve: 0,
    bladeThickness: 0.004,
    ...over,
  }) as unknown as KnifeShape;

describe('knife materials', () => {
  it('marks bright blade colors as not dark', () => {
    expect(isDarkFinish(shape({ bladeColor: 0xb8bec8 }))).toBe(false);
  });

  it('marks near-black blade colors as dark finishes', () => {
    expect(isDarkFinish(shape({ bladeColor: 0x101012 }))).toBe(true);
  });

  it('builds the six named materials for every knife', () => {
    const mats = createKnifeMaterials(shape());
    const bundle: Array<[keyof typeof mats, string]> = [
      ['blade', 'knife_blade'],
      ['edge', 'knife_edge'],
      ['handle', 'knife_handle'],
      ['accent', 'knife_metal'], // the default shape's dark accent reads as metal
      ['pin', 'knife_pin'],
      ['liner', 'knife_liner'],
    ];
    for (const [key, name] of bundle) {
      expect(mats[key]).toBeDefined();
      expect(mats[key].name).toBe(name);
    }
  });

  it('a dark blade gets a lower metalness and darker color than the raw color', () => {
    const dark = createKnifeMaterials(shape({ bladeColor: 0x14161a }));
    expect(dark.blade.metalness).toBe(0.7);
    expect(dark.blade.roughness).toBe(0.72);
    const hex = (dark.blade.color as { getHex(): number }).getHex();
    expect(hex).not.toBe(0x14161a);
  });

  it('a saturated accent reads as plastic, a dark desaturated one as metal', () => {
    const plastic = createKnifeMaterials(shape({ accentColor: 0xff3333 }));
    expect(plastic.accent.name).toBe('knife_accent');
    expect(plastic.accent.metalness).toBe(0.0);
    const metal = createKnifeMaterials(shape({ accentColor: 0x050505 }));
    expect(metal.accent.name).toBe('knife_metal');
    expect(metal.accent.metalness).toBe(0.5); // darker accents get less shine
  });

  it('the handle material follows the handle style', () => {
    // the skeleton contract renames only the skeleton frame to bare metal
    const grip = createKnifeMaterials(shape({ handle: 'grip' }));
    expect(grip.handle.name).toBe('knife_handle');
    expect(grip.handle.roughness).toBeCloseTo(0.82);
    expect(grip.handle.userData.handleStyle).toBe('grip');
    const wood = createKnifeMaterials(shape({ handle: 'wood' }));
    expect(wood.handle.name).toBe('knife_handle');
    expect(wood.handle.userData.handleStyle).toBe('wood');
    const cord = createKnifeMaterials(shape({ handle: 'cord' }));
    expect(cord.handle.name).toBe('knife_handle');
    expect(cord.handle.userData.handleStyle).toBe('cord');
    const skeleton = createKnifeMaterials(shape({ handle: 'skeleton' }));
    expect(skeleton.handle.name).toBe('knife_metal');
  });

  it('a skeleton handle reports the metal contract name for the finish system', () => {
    const mats = createKnifeMaterials(shape({ handle: 'skeleton' }));
    // the public name is overridden for the finish system, userData keeps the style
    expect(mats.handle.name).toBe('knife_metal');
    expect(mats.handle.userData.handleStyle).toBe('skeleton');
  });
});

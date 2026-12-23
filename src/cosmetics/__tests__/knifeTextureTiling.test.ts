import type { Texture } from 'three';
import { describe, expect, it } from 'vitest';
import {
  braidColor, braidNormal, brushedColor, brushedRoughness, pebbleNormal, woodGrain,
} from '../knife/textures';

/** mean step between each texel column and the next, the last entry being the wrap back to column 0 */
function columnSteps(texture: Texture): number[] {
  const { data, width, height } = texture.image as { data: Uint8Array; width: number; height: number };
  const at = (x: number, y: number) => data[(y * width + (x % width)) * 4];
  return Array.from({ length: width }, (_, x) => {
    let sum = 0;
    for (let y = 0; y < height; y += 1) sum += Math.abs(at(x + 1, y) - at(x, y));
    return sum / height;
  });
}

// knife uvs run past 1 along the blade and the handle, so a tile edge lands on visible metal and wood
describe('procedural knife textures', () => {
  it.each([
    ['brushed roughness', brushedRoughness],
    ['brushed colour', brushedColor],
    ['wood grain', woodGrain],
    ['braid colour', braidColor],
    ['braid normal', braidNormal],
    ['pebble normal', pebbleNormal],
  ])('%s repeats along u without a seam', (_name, make) => {
    const steps = columnSteps(make());
    const wrap = steps.pop()!;
    // rounding to 8 bits moves a column mean by a fraction of a level
    expect(wrap).toBeLessThanOrEqual(Math.max(...steps) + 0.5);
  });
});

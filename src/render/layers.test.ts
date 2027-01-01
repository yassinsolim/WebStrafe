import { Group, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { EFFECTS_LAYER, onEffectsLayer } from './layers';

describe('layers', () => {
  it('the effects layer is channel 3', () => {
    expect(EFFECTS_LAYER).toBe(3);
  });

  it('moves an object and every child onto the effects layer', () => {
    const group = new Group();
    const child = new Mesh(undefined, new MeshBasicMaterial());
    const grandchild = new Mesh(undefined, new MeshBasicMaterial());
    child.add(grandchild);
    group.add(child);
    onEffectsLayer(group);
    // layer 3 masks to 1 << 3
    expect(group.layers.mask).toBe(1 << EFFECTS_LAYER);
    expect(child.layers.mask).toBe(1 << EFFECTS_LAYER);
    expect(grandchild.layers.mask).toBe(1 << EFFECTS_LAYER);
    // the traversal is not destructive beyond layers
    expect(child.children).toContain(grandchild);
  });

  it('returns the same object, ready to be placed in the scene', () => {
    const group = new Group();
    expect(onEffectsLayer(group)).toBe(group);
  });
});

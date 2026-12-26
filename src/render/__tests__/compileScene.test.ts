import { PerspectiveCamera, Scene, type Material, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { compileScene } from '../compileScene';

describe('compileScene', () => {
  it('settles when a material is disposed while its program is still compiling', async () => {
    const kept = { name: 'kept' } as Material;
    const disposed = { name: 'disposed' } as Material;
    let polls = 0;
    const programs = new Map<Material, { isReady(): boolean }>([
      [kept, { isReady: () => ++polls > 2 }],
      [disposed, { isReady: () => false }],
    ]);
    const renderer = {
      compile: () => new Set([kept, disposed]),
      extensions: { has: () => true },
      properties: { get: (material: Material) => ({ currentProgram: programs.get(material) }) },
    } as unknown as WebGLRenderer;
    const scene = new Scene();
    const done = compileScene(renderer, scene, new PerspectiveCamera());
    programs.delete(disposed);
    await expect(done).resolves.toBe(scene);
    expect(polls).toBe(3);
  });
});

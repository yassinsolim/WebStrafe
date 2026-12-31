import { Mesh, Texture, type BufferGeometry, type Material, type Object3D } from 'three';
import type { LoadedMap } from './types';

/**
 * frees everything a loaded map put on the gpu. removing its root from the
 * scene is not enough: three keeps the buffers and textures of anything that was
 * drawn until it is disposed, so every map switch used to leave a whole map behind.
 *
 * lightmapped meshes swap their gltf materials out and keep them in
 * userData.sourceMaterials (see applyLightmaps); those hold the textures and go too.
 * normal maps generated from the albedos belong to MapEnvironment, not to the map.
 */
export function disposeLoadedMap(map: LoadedMap): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const collect = (root: Object3D): void => {
    root.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      geometries.add(child.geometry);
      const drawn: Material[] = Array.isArray(child.material) ? child.material : [child.material];
      const sources: Material[] = child.userData.sourceMaterials ?? drawn;
      for (const material of drawn) materials.add(material);
      for (const material of sources) {
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof Texture) textures.add(value);
        }
      }
    });
  };
  collect(map.sceneRoot);
  collect(map.collisionRoot);
  for (const lightmap of map.lightmaps ?? []) {
    if (lightmap) textures.add(lightmap);
  }

  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) {
    texture.dispose();
    // decoded pixels live outside the js heap, so the gc sees no hurry to free them
    const image = texture.source.data as { close?: () => void } | null | undefined;
    image?.close?.();
  }
}

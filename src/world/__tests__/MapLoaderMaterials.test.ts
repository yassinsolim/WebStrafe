import { BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshPhongMaterial, MeshStandardMaterial, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { MapLoader } from '../MapLoader';

function normalized(material: Mesh['material']): Mesh {
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), material);
  const root = new Group();
  root.add(mesh);
  const loader = new MapLoader() as unknown as { normalizeRenderRoot(root: Group): void };
  loader.normalizeRenderRoot(root);
  return mesh;
}

describe('map scene materials', () => {
  it('an unlit gltf material keeps its texture and colour', () => {
    const map = new Texture();
    const unlit = new MeshBasicMaterial({ color: 0x336699, map });
    const mesh = normalized(unlit);
    expect(mesh.material).toBe(unlit);
    expect(unlit.map).toBe(map);
    expect(unlit.color.getHex()).toBe(0x336699);
    expect(unlit.side).toBe(DoubleSide);
  });

  it('a standard material is kept and any other kind gets a lit stand-in', () => {
    const lit = new MeshStandardMaterial();
    expect(normalized(lit).material).toBe(lit);
    expect(normalized(new MeshPhongMaterial()).material).toBeInstanceOf(MeshStandardMaterial);
  });
});

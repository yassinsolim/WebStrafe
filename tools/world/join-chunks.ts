/**
 * joins scenery meshes that share a material and stand close together, one draw call each.
 * builders name their chunks by part (walls, cover, loggia); in a compact arena they are all in
 * view at once, so the split only costs draws. spread out chunks stay apart for frustum culling.
 */
import type { Document, Node } from '@gltf-transform/core';
import { getBounds } from '@gltf-transform/core';
import { joinPrimitives } from '@gltf-transform/functions';

/** `reach` is the longest side of a joined mesh in metres. over 256 its position grid gets coarser, see optimize-glb.ts */
export function joinChunks(document: Document, reach = 150): void {
  const groups = new Map<string, { nodes: Node[]; min: number[]; max: number[] }[]>();
  for (const node of document.getRoot().listNodes()) {
    const [primitive, second] = node.getMesh()?.listPrimitives() ?? [];
    const material = primitive?.getMaterial()?.getName();
    // water and land are found by name at runtime
    if (!material || second || material === 'terrain' || node.getName().startsWith('ws_')) continue;
    const key = `${material} ${primitive.listSemantics().sort().join()}`;
    const { min, max } = getBounds(node);
    const parts = groups.get(key) ?? [];
    groups.set(key, parts);
    const near = parts.find((part) => min.every((v, i) => Math.max(max[i], part.max[i]) - Math.min(v, part.min[i]) <= reach));
    if (near) {
      near.nodes.push(node);
      near.min = near.min.map((v, i) => Math.min(v, min[i]));
      near.max = near.max.map((v, i) => Math.max(v, max[i]));
    } else {
      parts.push({ nodes: [node], min, max });
    }
  }
  for (const { nodes } of [...groups.values()].flat()) {
    if (nodes.length < 2) continue;
    const joined = joinPrimitives(nodes.map((node) => node.getMesh()!.listPrimitives()[0]));
    const mesh = nodes[0].getMesh()!;
    mesh.listPrimitives()[0].dispose();
    mesh.addPrimitive(joined);
    for (const node of nodes.slice(1)) {
      node.getMesh()!.dispose();
      node.dispose();
    }
  }
}

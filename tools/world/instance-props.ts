/**
 * puts the props of a map (props.json, written by tools/blender/maps/proplib.py) into its
 * scene.glb as EXT_mesh_gpu_instancing nodes: one node, and one draw call, per model and cluster.
 * the clusters of a model that are too light to be worth culling share one.
 *
 * each instance carries the baked light it stands in as `_COLOR_0`, see MapLoader.ts.
 */
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { Node, NodeIO, Scene, type Accessor, type Document, type Mesh } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshGPUInstancing } from '@gltf-transform/extensions';
import { mergeDocuments, unpartition } from '@gltf-transform/functions';
import sharp from 'sharp';
import { joinChunks } from './join-chunks';

interface PropGroup {
  /** a file of the library, or its `_far` mesh */
  model: string;
  cluster: string;
  places: {
    translation: [number, number, number];
    rotation: [number, number, number, number];
    scale: [number, number, number];
    light: [number, number, number, number];
  }[];
}

/** clusters of one model join up to this many triangles, drawing them unseen costs less than another draw call */
const LIGHT_BATCH = 20000;

function trianglesIn(mesh: Mesh): number {
  return mesh.listPrimitives().reduce((sum, p) => sum + (p.getIndices()?.getCount() ?? 0), 0) / 3;
}

function joinLightClusters(groups: PropGroup[], meshes: Map<string, Mesh>): PropGroup[] {
  const open = new Map<string, PropGroup>();
  const joined: PropGroup[] = [];
  for (const group of [...groups].sort((a, b) => a.places.length - b.places.length)) {
    const mesh = meshes.get(group.model);
    if (!mesh) throw new Error(`the prop library has no mesh ${group.model}`);
    const batch = open.get(group.model);
    if (batch && (batch.places.length + group.places.length) * trianglesIn(mesh) <= LIGHT_BATCH) {
      batch.cluster += `+${group.cluster}`;
      batch.places.push(...group.places);
    } else {
      const next = { ...group, places: [...group.places] };
      open.set(group.model, next);
      joined.push(next);
    }
  }
  return joined;
}

export async function instanceProps(input: string, output: string, placesFile: string, library: string, joinReach?: number): Promise<void> {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const document: Document = await io.read(input);
  const groups = JSON.parse(await readFile(placesFile, 'utf8')) as PropGroup[];
  joinChunks(document, joinReach);
  const root = document.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const meshes = new Map<string, Mesh>();
  for (const file of new Set(groups.map((g) => g.model.replace(/_far$/, '')))) {
    const prop = await io.read(path.join(library, `${file}.glb`));
    // what has a far mesh grows outside the play space, and relief needs less than colour
    const scenery = prop.getRoot().listNodes().some((node) => node.getName().endsWith('_far'));
    for (const texture of prop.getRoot().listTextures()) {
      const { width } = await sharp(texture.getImage()!).metadata();
      const size = Math.min(width, scenery ? 512 : 1024) / (texture.getName().endsWith('_n') ? 2 : 1);
      texture.setImage(new Uint8Array(await sharp(texture.getImage()!).resize(size).png().toBuffer())).setMimeType('image/png');
    }
    const merged = mergeDocuments(document, prop);
    for (const property of merged.values()) {
      if (property instanceof Node) {
        const mesh = property.getMesh();
        if (mesh) meshes.set(property.getName(), mesh.setName(property.getName()));
        property.dispose();
      } else if (property instanceof Scene) {
        property.dispose();
      }
    }
  }
  const instancing = document.createExtension(EXTMeshGPUInstancing).setRequired(true);
  const buffer = root.listBuffers()[0];
  let triangles = 0;
  const batches = joinLightClusters(groups, meshes);
  for (const { model, cluster, places } of batches) {
    const mesh = meshes.get(model)!;
    const attribute = (type: 'VEC3' | 'VEC4', array: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>): Accessor =>
      document.createAccessor().setType(type).setArray(array).setNormalized(array instanceof Uint8Array).setBuffer(buffer);
    const batch = instancing.createInstancedMesh()
      .setAttribute('TRANSLATION', attribute('VEC3', new Float32Array(places.flatMap((p) => p.translation))))
      .setAttribute('ROTATION', attribute('VEC4', new Float32Array(places.flatMap((p) => p.rotation))))
      .setAttribute('SCALE', attribute('VEC3', new Float32Array(places.flatMap((p) => p.scale))))
      .setAttribute('_COLOR_0', attribute('VEC4', new Uint8Array(places.flatMap((p) => p.light.map((v) => Math.round(v * 255))))));
    scene.addChild(document.createNode(`props_${cluster}__${model}`).setMesh(mesh).setExtension('EXT_mesh_gpu_instancing', batch));
    triangles += trianglesIn(mesh) * places.length;
  }
  await document.transform(unpartition());
  await io.write(output, document);
  console.log(`[props] ${batches.length} instanced draws, ${meshes.size} meshes, ${Math.round(triangles)} triangles if all are in view`);
}

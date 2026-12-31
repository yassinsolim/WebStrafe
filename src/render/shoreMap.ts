import {
  Box3,
  Camera,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  Mesh,
  RedFormat,
  Scene,
  ShaderMaterial,
  Vector4,
  WebGLRenderTarget,
  type Object3D,
  type WebGLRenderer,
} from 'three';

/** water deeper than this looks the same, metres */
export const DEEP_WATER_M = 40;
/** the map reaches this much further than the detailed land, or this far across at least */
const MARGIN = 1.25;
const MIN_SIDE_M = 2400;
const SIZE = 2048;

/** the texture holds 1 at the shore and 0 at `bed` metres down */
export interface ShoreMap {
  target: WebGLRenderTarget;
  /** min x, min z, 1 / width and 1 / length of the square it covers */
  region: Vector4;
  /** height of the water, metres */
  level: number;
  /** how far down the lowest ground is, metres. most maps have a flat bed just under the water */
  bed: number;
}

// drawn from above without a camera, the highest ground wins
const VERTEX = /* glsl */ `
uniform vec4 region;
varying float vHeight;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vHeight = world.y;
  gl_Position = vec4((world.xz - region.xy) * region.zw * 2.0 - 1.0, -clamp(world.y / 2000.0, -1.0, 1.0), 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform float level;
uniform float bed;
varying float vHeight;
void main() {
  gl_FragColor = vec4(clamp(1.0 + (vHeight - level) / bed, 0.0, 2.0), 0.0, 0.0, 1.0);
}
`;

/**
 * how deep the water is around the map: the `terrain` meshes seen from above, drawn
 * once when the map loads. without it a lake has no shallows and no shoreline.
 * null when the map has no water or no land next to it.
 */
export function renderShoreMap(renderer: WebGLRenderer, root: Object3D): ShoreMap | null {
  root.updateMatrixWorld(true);
  const land: Mesh[] = [];
  const water = new Box3();
  root.traverse((child) => {
    if (!(child instanceof Mesh) || Array.isArray(child.material)) return;
    if (child.material.name === 'terrain') land.push(child);
    else if (child.material.name === 'water_lake') water.expandByObject(child);
  });
  if (land.length === 0 || water.isEmpty()) return null;

  // the finest mesh is the ground around the play area, the others only fill the horizon
  const box = new Box3().setFromObject(land.reduce((a, b) => (density(b) > density(a) ? b : a)));
  const side = Math.max((box.max.x - box.min.x) * MARGIN, (box.max.z - box.min.z) * MARGIN, MIN_SIDE_M);
  const region = new Vector4((box.min.x + box.max.x - side) / 2, (box.min.z + box.max.z - side) / 2, 1 / side, 1 / side);
  const level = water.max.y;
  const lowest = land.reduce((y, mesh) => Math.min(y, new Box3().setFromObject(mesh).min.y), level);
  const bed = Math.min(Math.max(level - lowest, 1), DEEP_WATER_M);
  const material = new ShaderMaterial({
    name: 'ShoreMap',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { region: { value: region }, level: { value: level }, bed: { value: bed } },
    side: DoubleSide,
    toneMapped: false,
  });
  const scene = new Scene();
  scene.matrixWorldAutoUpdate = false;
  for (const source of land) {
    const copy = new Mesh(source.geometry, material);
    copy.matrixWorld.copy(source.matrixWorld);
    copy.frustumCulled = false;
    scene.add(copy);
  }
  const target = new WebGLRenderTarget(SIZE, SIZE, {
    type: HalfFloatType,
    format: RedFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  });
  target.texture.name = 'ShoreMap';
  const previous = renderer.getRenderTarget();
  const alpha = renderer.getClearAlpha();
  const shadows = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearAlpha(0);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, new Camera());
  renderer.setRenderTarget(previous);
  renderer.setClearAlpha(alpha);
  renderer.shadowMap.autoUpdate = shadows;
  material.dispose();
  return { target, region, level, bed };
}

/** vertices per square metre of ground */
function density(mesh: Mesh): number {
  const box = new Box3().setFromObject(mesh);
  return mesh.geometry.getAttribute('position').count / Math.max(1, (box.max.x - box.min.x) * (box.max.z - box.min.z));
}

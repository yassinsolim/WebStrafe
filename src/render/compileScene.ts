import type { Camera, Material, Object3D, Scene, WebGLRenderer } from 'three';

interface PolledProgram {
  isReady(): boolean;
}

const POLL_MS = 10;

/**
 * `renderer.compileAsync` that survives a material being disposed while it waits.
 *
 * three polls `currentProgram.isReady()` from a timer. A material disposed in the
 * meantime (a stand-in part swapped for the real one) has no program any more, the
 * timer throws and the promise never settles, which leaves the loading screen up.
 */
export async function compileScene(
  renderer: WebGLRenderer,
  scene: Object3D,
  camera: Camera,
  target: Scene | null = null,
): Promise<Object3D> {
  const pending = renderer.compile(scene, camera, target) as unknown as Set<Material>;
  const properties = renderer.properties as unknown as { get(material: Material): { currentProgram?: PolledProgram } };
  const sweep = () => {
    for (const material of pending) {
      if (properties.get(material).currentProgram?.isReady() ?? true) pending.delete(material);
    }
  };
  // without the extension isReady() blocks on the driver, so give it a moment first
  if (renderer.extensions.has('KHR_parallel_shader_compile')) sweep();
  while (pending.size > 0) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    sweep();
  }
  return scene;
}

/** routes every `compileAsync` on this renderer through `compileScene` */
export function installSafeCompile(renderer: WebGLRenderer): void {
  renderer.compileAsync = ((scene: Object3D, camera: Camera, target: Scene | null = null) =>
    compileScene(renderer, scene, camera, target)) as WebGLRenderer['compileAsync'];
}

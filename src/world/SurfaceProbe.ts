import { Mesh, Raycaster, Vector3, type Material, type Object3D } from 'three';
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh';
import { surfaceProfile, type SurfaceKind } from '../render/worldMaterials';

/** the drawn surface a round ended on, in world space */
export interface SurfaceHit {
  kind: SurfaceKind;
  point: Vector3;
  normal: Vector3;
}

/** how far in front of the collision hull drawn trim may stand along the shot, metres */
const LOOK_BACK_M = 0.6;
const LOOK_PAST_M = 0.3;

/**
 * tells what a bullet hit by casting a short ray against the render meshes
 * (the collision mesh has no materials, and arches or piers stand proud of
 * it). each map mesh gets a bvh once, built indirect so the render index
 * buffer is left alone.
 */
export class SurfaceProbe {
  private readonly meshes: Mesh[] = [];
  private readonly raycaster = new Raycaster();
  private readonly origin = new Vector3();
  private readonly dir = new Vector3();

  constructor(root: Object3D) {
    root.updateMatrixWorld(true);
    root.traverse((child) => {
      if (!(child instanceof Mesh) || !child.geometry.getAttribute('position')) return;
      if (!child.geometry.boundsTree) {
        child.geometry.boundsTree = new MeshBVH(child.geometry, { indirect: true });
      }
      child.raycast = acceleratedRaycast;
      this.meshes.push(child);
    });
    this.raycaster.firstHitOnly = true;
  }

  /** drawn surface around `point` for a round travelling along `direction`, or null */
  surfaceAt(point: Vector3, direction: Vector3): SurfaceHit | null {
    if (this.meshes.length === 0 || direction.lengthSq() < 1e-10) return null;
    this.dir.copy(direction).normalize();
    this.origin.copy(point).addScaledVector(this.dir, -LOOK_BACK_M);
    this.raycaster.set(this.origin, this.dir);
    this.raycaster.near = 0;
    this.raycaster.far = LOOK_BACK_M + LOOK_PAST_M;
    const hit = this.raycaster.intersectObjects(this.meshes, false)[0];
    if (!hit?.face) return null;
    const mesh = hit.object as Mesh;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const group = Array.isArray(mesh.material)
      ? mesh.geometry.groups.find((g) => hit.faceIndex !== undefined && hit.faceIndex !== null && hit.faceIndex * 3 >= g.start && hit.faceIndex * 3 < g.start + g.count)
      : undefined;
    const material: Material | undefined = group ? materials[group.materialIndex ?? 0] : materials[0];
    const tagged = material?.userData?.surface as SurfaceKind | undefined;
    const normal = hit.face.normal.clone().transformDirection(mesh.matrixWorld);
    // a double-sided sheet hit from behind still throws its dust back at the shooter
    if (normal.dot(this.dir) > 0) normal.negate();
    return { kind: tagged ?? surfaceProfile(material?.name).kind, point: hit.point.clone(), normal };
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.boundsTree = undefined;
    }
    this.meshes.length = 0;
  }
}

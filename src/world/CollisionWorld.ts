import {
  Box3,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Line3,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Raycaster,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { acceleratedRaycast, ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import type { CapsuleShape, GroundProbe } from '../movement/types';

export interface TraceResult {
  hit: boolean;
  fraction: number;
  normal: Vector3;
  position: Vector3;
}

export interface WorldRayHit {
  point: Vector3;
  normal: Vector3;
  distance: number;
}

export interface CollisionAdapter {
  queryGround(feetPosition: Vector3, capsule: CapsuleShape, probeDistance: number): GroundProbe | null;
  traceCapsule(startFeet: Vector3, endFeet: Vector3, capsule: CapsuleShape): TraceResult;
  resolveCapsulePosition(feetPosition: Vector3, capsule: CapsuleShape): OverlapResult;
}

export interface OverlapResult {
  collided: boolean;
  normal: Vector3;
  depth: number;
  position: Vector3;
}

/** a triangle near the current sweep, with its plane for a quick side test */
interface SweepCandidate {
  triangle: ExtendedTriangle;
  normal: Vector3;
  offset: number;
}

const DOWN = new Vector3(0, -1, 0);
const UP = new Vector3(0, 1, 0);
const SKIN_WIDTH = 0.0005;
const SWEEP_STEPS = 12;
const BISECT_STEPS = 8;
const RESOLVE_PASSES = 3;
/** slack on the cheap rejects so rounding can never drop a triangle the exact test would hit */
const REJECT_EPS = 1e-6;

export class CollisionWorld implements CollisionAdapter {
  private collisionGeometry: BufferGeometry | null = null;
  private collisionMesh: Mesh | null = null;
  private tree: MeshBVH | null = null;

  // capsule queries run several times per tick for every player, so they work on
  // these fields and preallocated callbacks instead of fresh vectors and closures
  private readonly segment = new Line3();
  private radius = 0;
  private readonly queryBox = new Box3();
  private readonly candidates: SweepCandidate[] = [];
  private candidateCount = 0;
  private readonly contactPush = new Vector3();
  private readonly contactNormal = new Vector3();
  private contactDepth = 0;
  private contacts = 0;
  private readonly sweepStart = new Vector3();
  private readonly sweepEnd = new Vector3();
  private readonly samplePosition = new Vector3();
  private readonly tempTriPoint = new Vector3();
  private readonly tempCapsulePoint = new Vector3();
  private readonly tempPush = new Vector3();
  private readonly tempPosition = new Vector3();
  private readonly boxQuery = (box: Box3): boolean => box.intersectsBox(this.queryBox);
  private readonly gatherQuery = {
    intersectsBounds: this.boxQuery,
    intersectsTriangle: (triangle: ExtendedTriangle): boolean => {
      this.addCandidate(triangle);
      return false;
    },
  };
  private readonly resolveQuery = {
    intersectsBounds: this.boxQuery,
    intersectsTriangle: (triangle: ExtendedTriangle): boolean => {
      if (this.isOutOfReach(triangle)) {
        return false;
      }
      const depth = this.addContact(triangle);
      if (depth > 0) {
        this.segment.start.addScaledVector(this.tempPush, depth + SKIN_WIDTH);
        this.segment.end.addScaledVector(this.tempPush, depth + SKIN_WIDTH);
      }
      return false;
    },
  };
  private readonly losRaycaster = new Raycaster();

  public clear(): void {
    this.collisionGeometry?.dispose();
    this.collisionGeometry = null;
    this.collisionMesh = null;
    this.tree = null;
  }

  public hasCollision(): boolean {
    return this.collisionGeometry !== null;
  }

  public getCollisionMesh(): Mesh | null {
    return this.collisionMesh;
  }

  public setCollisionFromRoot(root: Object3D): void {
    const merged = this.mergeRootToGeometry(root);
    this.setCollisionGeometry(merged);
  }

  public setCollisionGeometry(geometry: BufferGeometry): void {
    this.clear();

    const merged = geometry.clone();
    const position = merged.getAttribute('position');
    if (!position || position.count < 3) {
      throw new Error('Collision geometry is empty or missing position data.');
    }
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    this.tree = new MeshBVH(merged, {
      maxLeafSize: 16,
      indirect: false,
      strategy: 0,
    });
    // acceleratedRaycast looks the tree up on the geometry
    (merged as BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = this.tree;

    this.collisionGeometry = merged;
    this.collisionMesh = new Mesh(
      merged,
      new MeshBasicMaterial({
        color: 0x00ff00,
        wireframe: true,
        transparent: true,
        opacity: 0.08,
        depthWrite: false,
        visible: false,
        // Imported collision meshes are authored for capsule queries, where
        // winding is irrelevant. LOS and firearm rays must still hit either
        // side (notably the generated range floor, whose top is back-facing).
        side: DoubleSide,
      }),
    );
    this.collisionMesh.name = 'CollisionMesh';
    // Use the BVH for exact, fast raycasts (line-of-sight queries).
    this.collisionMesh.raycast = acceleratedRaycast;
  }

  /**
   * Exact line-of-sight test: returns true if the segment from `from` to `to`
   * is blocked by collision geometry. Uses the BVH raycaster (not the capsule
   * sweep), so it never tunnels through thin walls regardless of segment length.
   */
  public segmentIntersectsGeometry(from: Vector3, to: Vector3): boolean {
    const delta = this.tempPush.copy(to).sub(from);
    const distance = delta.length();
    return distance >= 1e-6 && this.raycastGeometry(from, delta, distance) !== null;
  }

  /** Returns the first world-geometry hit for a ray, including impact normal. */
  public raycastGeometry(from: Vector3, direction: Vector3, maxDistance: number): WorldRayHit | null {
    if (!this.collisionMesh || maxDistance <= 0 || direction.lengthSq() < 1e-12) {
      return null;
    }
    const normalized = this.tempPush.copy(direction).normalize();
    this.losRaycaster.set(from, normalized);
    this.losRaycaster.near = 0;
    this.losRaycaster.far = maxDistance;
    this.losRaycaster.firstHitOnly = true;
    const hit = this.losRaycaster.intersectObject(this.collisionMesh, false)[0];
    if (!hit) {
      return null;
    }
    const normal = hit.face?.normal.clone().normalize() ?? UP.clone();
    // Always face the impact normal back toward the incoming ray so decals and
    // sparks sit on the player-visible surface even for back-face hits.
    if (normal.dot(normalized) > 0) {
      normal.negate();
    }
    return {
      point: hit.point.clone(),
      normal,
      distance: hit.distance,
    };
  }

  public resolveCapsulePosition(feetPosition: Vector3, capsule: CapsuleShape): OverlapResult {
    this.resetContacts();
    if (!this.tree) {
      return { collided: false, normal: UP.clone(), depth: 0, position: feetPosition.clone() };
    }
    this.setCapsule(feetPosition, capsule);
    const { start, end } = this.segment;
    for (let pass = 0; pass < RESOLVE_PASSES; pass += 1) {
      const before = this.contacts;
      this.queryBox.makeEmpty();
      this.queryBox.expandByPoint(start);
      this.queryBox.expandByPoint(end);
      this.queryBox.min.addScalar(-this.radius);
      this.queryBox.max.addScalar(this.radius);
      this.tree.shapecast(this.resolveQuery);
      if (this.contacts === before) {
        break;
      }
    }
    return {
      collided: this.contacts > 0,
      normal: this.contactDirection(new Vector3()),
      depth: this.contactDepth,
      position: start.clone().addScaledVector(UP, -this.radius),
    };
  }

  public queryGround(feetPosition: Vector3, capsule: CapsuleShape, probeDistance: number): GroundProbe | null {
    const target = this.tempPosition.copy(feetPosition).addScaledVector(DOWN, probeDistance);
    const trace = this.traceCapsule(feetPosition, target, capsule);
    if (!trace.hit) {
      return null;
    }

    const normal = trace.normal.clone();
    if (normal.y < 0) {
      normal.negate();
    }

    const clampedDot = MathUtils.clamp(normal.dot(UP), -1, 1);
    const slopeAngleDeg = MathUtils.radToDeg(Math.acos(clampedDot));
    const distance = Math.max(0, feetPosition.y - trace.position.y);
    return {
      distance,
      position: trace.position.clone(),
      normal,
      slopeAngleDeg,
    };
  }

  public traceCapsule(startFeet: Vector3, endFeet: Vector3, capsule: CapsuleShape): TraceResult {
    if (!this.tree) {
      return {
        hit: false,
        fraction: 1,
        normal: UP.clone(),
        position: endFeet.clone(),
      };
    }

    const delta = this.tempPosition.copy(endFeet).sub(startFeet);
    const start = this.sweepStart.copy(startFeet);
    const end = this.sweepEnd.copy(start).add(delta);
    this.gatherCandidates(start, end, capsule);

    const startResolved = this.resolveIfTouching(start, capsule);
    if (startResolved.collided) {
      start.copy(startResolved.position);
      end.copy(start).add(delta);
      this.gatherCandidates(start, end, capsule);
    }
    if (delta.lengthSq() < 1e-12) {
      return {
        hit: startResolved.collided,
        fraction: startResolved.collided ? 0 : 1,
        normal: startResolved.normal,
        position: startResolved.position,
      };
    }

    let low = 0;
    let high = 1;
    let collided = false;
    if (this.candidateCount > 0) {
      for (let i = 1; i <= SWEEP_STEPS; i += 1) {
        const t = i / SWEEP_STEPS;
        if (this.touchesAt(this.sampleSweep(t), capsule)) {
          collided = true;
          low = (i - 1) / SWEEP_STEPS;
          high = t;
          break;
        }
      }
    }

    if (!collided) {
      // the last sample was the end position itself, so there is nothing to resolve there
      return {
        hit: false,
        fraction: 1,
        normal: UP.clone(),
        position: end.clone(),
      };
    }

    for (let i = 0; i < BISECT_STEPS; i += 1) {
      const mid = (low + high) * 0.5;
      if (this.touchesAt(this.sampleSweep(mid), capsule)) {
        high = mid;
      } else {
        low = mid;
      }
    }

    // `high` always touches, so the impact normal comes from the contacts there
    this.setCapsule(this.sampleSweep(high), capsule);
    this.resetContacts();
    for (let i = 0; i < this.candidateCount; i += 1) {
      if (!this.isCandidateOutOfReach(this.candidates[i])) {
        this.addContact(this.candidates[i].triangle);
      }
    }
    const normal = this.contactDirection(new Vector3());

    const safeFraction = Math.max(0, high - 1e-4);
    const safe = this.resolveIfTouching(this.sampleSweep(safeFraction), capsule);
    return {
      hit: true,
      fraction: safeFraction,
      normal: normal.normalize(),
      position: safe.position,
    };
  }

  /** a point on the sweep, exactly on its ends at 0 and 1 */
  private sampleSweep(t: number): Vector3 {
    return this.samplePosition.set(
      MathUtils.lerp(this.sweepStart.x, this.sweepEnd.x, t),
      MathUtils.lerp(this.sweepStart.y, this.sweepEnd.y, t),
      MathUtils.lerp(this.sweepStart.z, this.sweepEnd.z, t),
    );
  }

  /** resolveCapsulePosition for a spot inside the gathered sweep, free when nothing touches it */
  private resolveIfTouching(feet: Vector3, capsule: CapsuleShape): OverlapResult {
    if (this.touchesAt(feet, capsule)) {
      return this.resolveCapsulePosition(feet, capsule);
    }
    return { collided: false, normal: UP.clone(), depth: 0, position: feet.clone() };
  }

  private setCapsule(feet: Vector3, capsule: CapsuleShape): void {
    this.radius = capsule.radius;
    this.segment.start.set(feet.x, feet.y + capsule.radius, feet.z);
    this.segment.end.set(
      feet.x,
      feet.y + Math.max(capsule.radius + SKIN_WIDTH, capsule.height - capsule.radius),
      feet.z,
    );
  }

  /** collects every triangle the capsule can touch between two feet positions, in BVH order */
  private gatherCandidates(start: Vector3, end: Vector3, capsule: CapsuleShape): void {
    const reach = capsule.radius + REJECT_EPS;
    const height = Math.max(capsule.radius * 2 + SKIN_WIDTH, capsule.height);
    this.queryBox.min.set(
      Math.min(start.x, end.x) - reach,
      Math.min(start.y, end.y) - REJECT_EPS,
      Math.min(start.z, end.z) - reach,
    );
    this.queryBox.max.set(
      Math.max(start.x, end.x) + reach,
      Math.max(start.y, end.y) + height + REJECT_EPS,
      Math.max(start.z, end.z) + reach,
    );
    this.candidateCount = 0;
    this.tree!.shapecast(this.gatherQuery);
  }

  private addCandidate(triangle: ExtendedTriangle): void {
    const { a, b, c } = triangle;
    const { min, max } = this.queryBox;
    if (
      (a.x > max.x && b.x > max.x && c.x > max.x) || (a.x < min.x && b.x < min.x && c.x < min.x)
      || (a.y > max.y && b.y > max.y && c.y > max.y) || (a.y < min.y && b.y < min.y && c.y < min.y)
      || (a.z > max.z && b.z > max.z && c.z > max.z) || (a.z < min.z && b.z < min.z && c.z < min.z)
    ) {
      return;
    }
    let candidate = this.candidates[this.candidateCount];
    if (!candidate) {
      candidate = { triangle: new ExtendedTriangle(), normal: new Vector3(), offset: 0 };
      this.candidates.push(candidate);
    }
    candidate.triangle.copy(triangle);
    candidate.triangle.getNormal(candidate.normal);
    candidate.offset = candidate.normal.dot(a);
    this.candidateCount += 1;
  }

  private touchesAt(feet: Vector3, capsule: CapsuleShape): boolean {
    this.setCapsule(feet, capsule);
    for (let i = 0; i < this.candidateCount; i += 1) {
      const candidate = this.candidates[i];
      if (
        !this.isCandidateOutOfReach(candidate)
        && candidate.triangle.closestPointToSegment(this.segment, this.tempTriPoint, this.tempCapsulePoint) < this.radius
      ) {
        return true;
      }
    }
    return false;
  }

  /** both ends of the capsule segment on one side of the plane, further away than the radius */
  private isCandidateOutOfReach(candidate: SweepCandidate): boolean {
    const reach = this.radius + REJECT_EPS;
    const startSide = candidate.normal.dot(this.segment.start) - candidate.offset;
    const endSide = candidate.normal.dot(this.segment.end) - candidate.offset;
    return (startSide > reach && endSide > reach)
      || (startSide < -reach && endSide < -reach)
      || this.isOutOfReach(candidate.triangle);
  }

  /** the triangle's bounds miss the capsule's bounds */
  private isOutOfReach(triangle: ExtendedTriangle): boolean {
    const { a, b, c } = triangle;
    const { start, end } = this.segment;
    const reach = this.radius + REJECT_EPS;
    return (a.x > start.x + reach && b.x > start.x + reach && c.x > start.x + reach)
      || (a.x < start.x - reach && b.x < start.x - reach && c.x < start.x - reach)
      || (a.z > start.z + reach && b.z > start.z + reach && c.z > start.z + reach)
      || (a.z < start.z - reach && b.z < start.z - reach && c.z < start.z - reach)
      || (a.y > end.y + reach && b.y > end.y + reach && c.y > end.y + reach)
      || (a.y < start.y - reach && b.y < start.y - reach && c.y < start.y - reach);
  }

  private resetContacts(): void {
    this.contacts = 0;
    this.contactDepth = 0;
    this.contactPush.set(0, 0, 0);
    this.contactNormal.copy(UP);
  }

  /**
   * Adds the overlap with one triangle to the contact state and returns its depth
   * (0 when they don't touch). `tempPush` is left holding the push direction.
   */
  private addContact(triangle: ExtendedTriangle): number {
    const distance = triangle.closestPointToSegment(this.segment, this.tempTriPoint, this.tempCapsulePoint);
    if (distance >= this.radius) {
      return 0;
    }
    const depth = this.radius - distance;
    this.tempPush.copy(this.tempCapsulePoint).sub(this.tempTriPoint);
    if (this.tempPush.lengthSq() < 1e-10) {
      triangle.getNormal(this.tempPush);
    }
    this.tempPush.normalize();
    this.contacts += 1;
    this.contactPush.addScaledVector(this.tempPush, depth);
    if (depth > this.contactDepth) {
      this.contactDepth = depth;
      this.contactNormal.copy(this.tempPush);
    }
    return depth;
  }

  /** average push direction, or the deepest contact's when the pushes cancel out */
  private contactDirection(target: Vector3): Vector3 {
    return this.contactPush.lengthSq() > 1e-10
      ? target.copy(this.contactPush).normalize()
      : target.copy(this.contactNormal);
  }

  private mergeRootToGeometry(root: Object3D): BufferGeometry {
    root.updateWorldMatrix(true, true);
    const geometries: BufferGeometry[] = [];

    root.traverse((child) => {
      if (!(child instanceof Mesh)) {
        return;
      }
      if (!child.geometry) {
        return;
      }

      const source = child.geometry.clone();
      source.applyMatrix4(child.matrixWorld);

      const nonIndexed = source.index ? source.toNonIndexed() : source;
      if (source !== nonIndexed) {
        source.dispose();
      }

      const position = nonIndexed.getAttribute('position');
      if (!position || position.count < 3) {
        nonIndexed.dispose();
        return;
      }

      const collisionGeom = new BufferGeometry();
      // Keep only position for collision so all meshes can merge regardless of render attributes.
      const positionArray = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i += 1) {
        const i3 = i * 3;
        positionArray[i3] = position.getX(i);
        positionArray[i3 + 1] = position.getY(i);
        positionArray[i3 + 2] = position.getZ(i);
      }
      collisionGeom.setAttribute('position', new Float32BufferAttribute(positionArray, 3));
      geometries.push(collisionGeom);
      nonIndexed.dispose();
    });

    if (geometries.length === 0) {
      return new BufferGeometry();
    }

    const merged = mergeGeometries(geometries, false);
    for (const geom of geometries) {
      geom.dispose();
    }

    if (!merged) {
      return new BufferGeometry();
    }
    return merged;
  }
}

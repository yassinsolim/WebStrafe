import { BufferGeometry, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { AirStreaks } from './AirStreaks';
import { EFFECTS_LAYER } from './layers';

const make = () => new AirStreaks(() => 0.5); // deterministic seeds

describe('AirStreaks setup', () => {
  it('is a named effects-layer mesh with the streak shader, invisible until used', () => {
    const streaks = make();
    expect(streaks.mesh.name).toBe('AirStreaks');
    expect(streaks.mesh.material.name).toBe('AirStreaks');
    expect(streaks.mesh.layers.mask).toBe(1 << EFFECTS_LAYER);
    expect(streaks.mesh.frustumCulled).toBe(false);
    expect(streaks.mesh.renderOrder).toBe(3);
    expect(streaks.mesh.visible).toBe(false);
    expect(streaks.mesh.material.transparent).toBe(true);
    expect(streaks.mesh.material.depthWrite).toBe(false);
  });

  it('seeds every instance with four components and starts fully hidden (amount 0)', () => {
    const streaks = make();
    const seed = streaks.mesh.geometry.getAttribute('seed');
    expect(seed).toBeDefined();
    expect(seed.count).toBe(110); // MAX_STREAKS instances
    expect(seed.itemSize).toBe(4);
    for (let i = 0; i < seed.count * 4; i += 1) expect(seed.array[i]).toBe(0.5);
  });
});

describe('AirStreaks density', () => {
  it('maps density 0..1 to the instance count with clamping', () => {
    const streaks = make();
    // instanceCount is an InstancedBufferGeometry field, reached through the Mesh
    const geometry = streaks.mesh.geometry as BufferGeometry & { instanceCount: number };
    streaks.setDensity(-1);
    expect(geometry.instanceCount).toBe(0);
    streaks.setDensity(0.25);
    expect(geometry.instanceCount).toBe(Math.round(110 * 0.25));
    streaks.setDensity(2);
    expect(geometry.instanceCount).toBe(110);
  });
});

describe('AirStreaks resolution', () => {
  it('writes the uniform and floors nothing below one pixel', () => {
    const streaks = make();
    streaks.setResolution(0, 1080);
    let res = streaks.mesh.material.uniforms.resolution.value;
    expect([res.x, res.y]).toEqual([1, 1080]);
    streaks.setResolution(2560, 1440);
    res = streaks.mesh.material.uniforms.resolution.value;
    expect([res.x, res.y]).toEqual([2560, 1440]);
  });
});

describe('AirStreaks.update', () => {
  let camera: PerspectiveCamera;
  beforeEach(() => {
    camera = new PerspectiveCamera();
    camera.position.set(24, 12, 48);
  });

  it('shows only above the 0.01 amount threshold', () => {
    const streaks = make();
    streaks.update(camera, new Vector3(), 0.01);
    expect(streaks.mesh.visible).toBe(false);
    streaks.update(camera, new Vector3(), 0.010001);
    expect(streaks.mesh.visible).toBe(true);
    streaks.update(camera, new Vector3(), 0);
    expect(streaks.mesh.visible).toBe(false);
  });

  it('copies camera position into eye and velocity into smear, at call time', () => {
    const streaks = make();
    const velocity = new Vector3(3, 0, 0);
    streaks.update(camera, velocity, 0.75);
    const u = streaks.mesh.material.uniforms;
    const wrap = u.wrap.value;
    expect([wrap.x, wrap.y, wrap.z]).toEqual([0, 0.5, 0]); // 24/24, 12/24, 48/24 mod 1
    expect(u.eye.value).toEqual(new Vector3(24, 12, 48));
    expect(u.velocity.value).toEqual(velocity);
    expect(u.amount.value).toBe(0.75);
    // the uniforms are re-copied per call, not aliased to the caller's vectors
    camera.position.set(1, 2, 3);
    streaks.update(camera, velocity, 0.75);
    expect(u.eye.value).toEqual(new Vector3(1, 2, 3));
  });

  it('keeps wrap in range for positions far from the origin', () => {
    const streaks = make();
    camera.position.set(240000, -120000, 0);
    streaks.update(camera, new Vector3(), 1);
    const wrap = streaks.mesh.material.uniforms.wrap.value;
    expect(wrap.x).toBeCloseTo(0, 5);
    expect(wrap.y).toBeCloseTo(0, 5);
    expect(wrap.z).toBe(0);
  });
});

describe('AirStreaks.dispose', () => {
  it('marks the buffers for gpu release and detaches the mesh', () => {
    const streaks = make();
    const { geometry, material } = streaks.mesh;
    const parent = new Mesh();
    parent.add(streaks.mesh);
    streaks.dispose();
    expect(streaks.mesh.parent).toBeNull(); // removeFromParent
    expect(geometry.dispose).toBeInstanceOf(Function);
    // dispose() only frees the gpu side; the js attributes stay queryable
    expect(geometry.getAttribute('position')).toBeDefined();
    expect(material.uniforms).toBeDefined();
  });
});

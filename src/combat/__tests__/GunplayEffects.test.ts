import { InstancedMesh, Matrix4, PointLight, Quaternion, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createSeededRandom } from '../Inaccuracy';
import { MuzzleLight } from '../effects/MuzzleLight';
import { CASING_LIFE_MS, CASING_PROFILES, CASINGS_PER_GUN, ShellCasings } from '../effects/ShellCasings';

/** an endless floor at y = 0 */
const floor = {
  raycastGeometry(from: Vector3, direction: Vector3, maxDistance: number) {
    const dir = direction.clone().normalize();
    if (dir.y >= 0) return null;
    const distance = -from.y / dir.y;
    if (distance < 0 || distance > maxDistance) return null;
    return { point: from.clone().addScaledVector(dir, distance), normal: new Vector3(0, 1, 0), distance };
  },
};
const nothing = { raycastGeometry: () => null };

const casingAt = (scene: Scene, weapon: string, index: number) => {
  const mesh = scene.getObjectByName(`ShellCasings:${weapon}`) as InstancedMesh;
  const matrix = new Matrix4();
  mesh.getMatrixAt(index, matrix);
  const position = new Vector3();
  const turn = new Quaternion();
  const scale = new Vector3();
  matrix.decompose(position, turn, scale);
  return { position, scale: scale.x, axis: new Vector3(0, 1, 0).applyQuaternion(turn) };
};

const FORWARD = new Vector3(0, 0, -1);

describe('ShellCasings', () => {
  it('makes each case the real size, metres', () => {
    const size = (weapon: 'deagle' | 'awp') => {
      const { outline } = CASING_PROFILES[weapon];
      return { length: Math.max(...outline.map(([, y]) => y)), head: 2 * Math.max(...outline.map(([r]) => r)) };
    };
    // .338 lapua magnum: 69 mm long, 14.9 mm head. .50 ae: 32.7 mm long, 14 mm body
    expect(size('awp').length).toBeCloseTo(0.069, 4);
    expect(size('awp').head).toBeCloseTo(0.0149, 4);
    expect(size('deagle').length).toBeCloseTo(0.0327, 4);
    expect(size('deagle').head).toBeCloseTo(0.014, 4);
  });

  it('throws a case out, bounces it on the floor and leaves it lying on its side', () => {
    const scene = new Scene();
    const bounces: number[] = [];
    const casings = new ShellCasings(scene, floor, {
      random: createSeededRandom(5),
      onBounce: (_weapon, _point, speed) => bounces.push(speed),
    });
    casings.eject('awp', new Vector3(0, 1.5, 0), new Vector3(2, 1.4, 0), FORWARD, 0);
    let peak = 0;
    for (let nowMs = 0; nowMs <= 4000; nowMs += 16) {
      casings.update(nowMs);
      const { position } = casingAt(scene, 'awp', 0);
      expect(position.y).toBeGreaterThan(0);
      peak = Math.max(peak, position.y);
    }
    expect(peak).toBeGreaterThan(1.55);
    // falls from about 1.6 m, then every bounce is softer
    expect(bounces[0]).toBeGreaterThan(4);
    expect(bounces.length).toBeGreaterThan(1);
    expect([...bounces].sort((a, b) => b - a)).toEqual(bounces);
    const rest = casingAt(scene, 'awp', 0);
    expect(rest.position.y).toBeCloseTo(0.0075, 3);
    expect(Math.abs(rest.axis.y)).toBeLessThan(0.01);
    expect(rest.position.x).toBeGreaterThan(0.5);
    casings.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('keeps up with a player who fires at surf speed', () => {
    const scene = new Scene();
    const casings = new ShellCasings(scene, nothing);
    casings.eject('deagle', new Vector3(0, 50, 0), new Vector3(2, 1, -30), FORWARD, 0);
    casings.update(100);
    expect(casingAt(scene, 'deagle', 0).position.z).toBeCloseTo(-3, 5);
    casings.dispose();
  });

  it('reuses the oldest case and shrinks the rest away', () => {
    const scene = new Scene();
    const casings = new ShellCasings(scene, floor);
    const meshes = [...scene.children];
    for (let shot = 0; shot < CASINGS_PER_GUN * 3; shot += 1) {
      casings.eject('deagle', new Vector3(0, 1.5, 0), new Vector3(2, 1, 0), FORWARD, shot * 50);
      casings.update(shot * 50);
    }
    expect(casings.getActiveCount()).toBe(CASINGS_PER_GUN);
    expect(scene.children).toEqual(meshes);
    const lastShotMs = (CASINGS_PER_GUN * 3 - 1) * 50;
    casings.update(lastShotMs + CASING_LIFE_MS + 200);
    const shrinking = casingAt(scene, 'deagle', CASINGS_PER_GUN - 1).scale;
    expect(shrinking).toBeGreaterThan(0);
    expect(shrinking).toBeLessThan(1);
    casings.update(lastShotMs + CASING_LIFE_MS + 1000);
    expect(casings.getActiveCount()).toBe(0);
    casings.dispose();
  });

  it('drops a case that falls off the map', () => {
    const scene = new Scene();
    const casings = new ShellCasings(scene, nothing);
    casings.eject('awp', new Vector3(), new Vector3(1, 1, 0), FORWARD, 0);
    casings.update(1000);
    expect(casings.getActiveCount()).toBe(1);
    casings.update(3000);
    expect(casings.getActiveCount()).toBe(0);
    casings.dispose();
  });

  it.each(['deagle', 'awp'])('builds the %s case with its outside facing out', (weapon) => {
    const scene = new Scene();
    const casings = new ShellCasings(scene, nothing);
    const { geometry } = scene.getObjectByName(`ShellCasings:${weapon}`) as InstancedMesh;
    const at = (corner: number) => new Vector3().fromBufferAttribute(geometry.attributes.position, geometry.index!.getX(corner));
    // signed volume: positive only when the triangles wind outwards
    let volume = 0;
    for (let i = 0; i < geometry.index!.count; i += 3) volume += at(i).dot(at(i + 1).cross(at(i + 2))) / 6;
    expect(volume).toBeGreaterThan(0);
    casings.dispose();
  });
});

describe('MuzzleLight', () => {
  it('burns out in a few frames without changing how many lights the scene has', () => {
    const scene = new Scene();
    const flash = new MuzzleLight(scene);
    const lights = () => scene.children.filter((child) => child instanceof PointLight && child.visible).length;
    expect(lights()).toBe(1);
    expect(flash.isLit()).toBe(false);
    flash.flash(new Vector3(1, 2, 3), 'awp', 1000);
    flash.update(1000);
    const peak = flash.light.intensity;
    flash.update(1016);
    expect(flash.light.intensity).toBeGreaterThan(0);
    expect(flash.light.intensity).toBeLessThan(peak);
    flash.update(1100);
    expect(flash.isLit()).toBe(false);
    expect(lights()).toBe(1);
    flash.dispose();
    expect(scene.children).toHaveLength(0);
  });
});

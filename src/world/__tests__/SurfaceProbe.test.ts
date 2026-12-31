// what a bullet lands on, read off the map's drawn materials: every kind gets
// its own family of material names, a userData tag wins over the name, and a
// sheet hit from behind still throws its dust back at the shooter
//
//   npm test
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Material, Mesh, Vector3 } from 'three';
import { surfaceProfile } from '../../render/worldMaterials';
import { SurfaceProbe } from '../SurfaceProbe';

/** one thin wall with one material, standing in the y-z plane */
function wall(name: string, kind?: string): Group {
  const material = new Material();
  material.name = name;
  if (kind) material.userData.surface = kind;
  const mesh = new Mesh(new BoxGeometry(0.1, 4, 4), material);
  mesh.position.set(2, 2, 2);
  const root = new Group();
  root.add(mesh);
  return root;
}

// the probe looks back along the shot from its end point: the end sits just
// in front of the near face at x = 1.95
const origin = new Vector3(1.75, 2, 2);
const direction = new Vector3(1, 0, 0);

describe('SurfaceProbe', () => {
  it.each([
    ['leaf_litter', 'sand'],
    ['prop_boulder_03', 'stone'],
    ['prop_gate_iron', 'metal'],
    ['prop_barrel', 'wood'],
    ['glow_lamp_small', 'emissive'],
    ['window_frame', 'glass'],
    ['cliff_face', 'stone'],
    ['steel_railing', 'metal'],
    ['crate_wood', 'wood'],
    ['dirt_patch', 'sand'],
    ['concrete_floor', 'concrete'],
  ])('reads %s as %s', (name, kind) => {
    expect(surfaceProfile(name).kind).toBe(kind);
  });

  it('reads a name that fits no family as generic', () => {
    expect(surfaceProfile('mystery_goo').kind).toBe('generic');
    expect(surfaceProfile(null).kind).toBe('generic');
  });

  it('keeps painted stripes and ramps nearly flat', () => {
    expect(surfaceProfile('concrete_ramp_A').normal).toBe(0.35);
    expect(surfaceProfile('yellow_hazard_wall').normal).toBe(0.35);
  });

  it('reports the material name of the mesh hit, not a guess', () => {
    const probe = new SurfaceProbe(wall('concrete_floor'));
    const hit = probe.surfaceAt(origin, direction);
    expect(hit?.kind).toBe('concrete');
    expect(hit?.point.x).toBeGreaterThan(0);
    expect(hit?.normal.z).toBe(0);
    probe.dispose();
  });

  it('a userData tag decides the kind before the name does', () => {
    const probe = new SurfaceProbe(wall('mystery_goo', 'metal'));
    expect(probe.surfaceAt(origin, direction)?.kind).toBe('metal');
    probe.dispose();
  });

  it('a sheet hit from behind throws its dust back at the shooter', () => {
    const probe = new SurfaceProbe(wall('crate_wood'));
    const hit = probe.surfaceAt(origin, direction);
    expect(hit).not.toBeNull();
    // the wall face the shooter sees faces -x: its normal points back at us
    expect(hit!.normal.x).toBeLessThan(0);
    probe.dispose();
  });

  it('finds nothing on an empty map and throws nothing away twice', () => {
    const probe = new SurfaceProbe(new Group());
    expect(probe.surfaceAt(origin, direction)).toBeNull();
    probe.dispose();
    probe.dispose();
  });
});

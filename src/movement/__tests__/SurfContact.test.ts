import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, MathUtils, Mesh, Vector3 } from 'three';
import { CollisionWorld } from '../../world/CollisionWorld';
import { MovementController } from '../MovementController';
import { defaultCvars } from '../cvars';
import type { MoveInput } from '../types';
import { rampHeight, rampWorld } from './testWorlds';

const DT = 1 / 128;
const IDLE: MoveInput = { forwardMove: 0, sideMove: 0, jumpPressed: false, jumpHeld: false };

function boxWorld(...boxes: { size: [number, number, number]; at: [number, number, number]; tiltDeg?: number }[]) {
  const root = new Group();
  for (const { size, at, tiltDeg = 0 } of boxes) {
    const mesh = new Mesh(new BoxGeometry(...size));
    mesh.position.set(...at);
    mesh.rotation.z = -MathUtils.degToRad(tiltDeg);
    root.add(mesh);
  }
  root.updateMatrixWorld(true);
  const world = new CollisionWorld();
  world.setCollisionFromRoot(root);
  return world;
}

const wall = { size: [1, 400, 400] as [number, number, number], at: [1, 100, 0] as [number, number, number] };
/** a slab whose top face starts at the origin and runs down +x (side 1) or up -x (side -1) */
function slab(tiltDeg: number, length: number, side: 1 | -1) {
  const a = MathUtils.degToRad(tiltDeg);
  const along = (side * length) / 2;
  return {
    size: [length, 1, 200] as [number, number, number],
    at: [Math.cos(a) * along - Math.sin(a) * 0.5, -Math.sin(a) * along - Math.cos(a) * 0.5, 0] as [number, number, number],
    tiltDeg,
  };
}

describe('plain walls are not surf ramps', () => {
  it.each([false, true])('falling along a wall you hold into is free fall (off a ramp just before: %s)', (offRamp) => {
    const mc = new MovementController();
    mc.reset(new Vector3(0, 100, 0), 0);
    if (offRamp) {
      mc.restoreState({ ...mc.captureState(), surfContactNormal: [0.6, 0.6, 0.529], surfContactGraceTicks: 20 });
    }
    mc.setVelocity(new Vector3(6, 0, -10));
    const world = boxWorld(wall);
    for (let i = 0; i < 64; i += 1) {
      mc.tick(DT, { ...IDLE, sideMove: 1 }, world);
    }
    const velocity = mc.getVelocity();
    expect(velocity.y).toBeCloseTo(-defaultCvars.sv_gravity * 64 * DT, 3);
    expect(velocity.z).toBeCloseTo(-10, 3);
  });

  it('autobhop beside a wall takes off as often as on open floor', () => {
    const world = boxWorld(wall, { size: [100, 1, 400], at: [0, -0.5, 0] });
    const jumps = (x: number, sideMove: number) => {
      const mc = new MovementController();
      mc.reset(new Vector3(x, 0.001, 180), 0);
      mc.setVelocity(new Vector3(0, 0, -8));
      let count = 0;
      for (let i = 0; i < 640; i += 1) {
        const before = mc.getVelocity().y;
        mc.tick(DT, { ...IDLE, jumpHeld: true, sideMove }, world);
        count += mc.getVelocity().y > before + 3 ? 1 : 0;
      }
      return count;
    };
    const open = jumps(-20, 0);
    expect(open).toBeGreaterThan(10);
    expect(jumps(0.1, 1)).toBe(open);
  });
});

describe('a wall across the end of a ramp', () => {
  it.each([12, 20])('takes a %i m/s hit without pinning you or throwing you up the ramp', (speed) => {
    const start = Math.tan(MathUtils.degToRad(55)) * 8 + 0.6;
    const world = boxWorld(slab(55, 40, -1), { size: [100, 100, 1], at: [0, 0, -5.5] });
    const mc = new MovementController();
    mc.reset(new Vector3(-8, start, 5), 0);
    mc.setVelocity(new Vector3(0, 0, -speed));
    let pinned = 0;
    for (let i = 0; i < 200; i += 1) {
      const before = mc.getFeetPosition();
      mc.tick(DT, { ...IDLE, sideMove: -1 }, world);
      const step = mc.getVelocity().length() * DT;
      pinned += step > 2 * DT && mc.getFeetPosition().distanceTo(before) < step * 0.2 ? 1 : 0;
    }
    expect(pinned).toBeLessThanOrEqual(2);
    expect(mc.getVelocity().z).toBeCloseTo(0, 1);
    expect(mc.getFeetPosition().y).toBeLessThan(start + 2);
  });
});

describe('jumping around ramps', () => {
  it.each([12, 18])('a second press %i ticks after a ramp jump does nothing in mid-air', (secondPress) => {
    const world = rampWorld(55);
    const mc = new MovementController();
    mc.reset(new Vector3(1.5, rampHeight(55, 1.5) + 0.01, 0), 0);
    mc.setVelocity(new Vector3(0, 0, -8));
    for (let i = 0; i < 8; i += 1) {
      mc.tick(DT, { ...IDLE, sideMove: -1 }, world);
    }
    let impulses = 0;
    for (let i = 0; i <= secondPress; i += 1) {
      const pressed = i === 0 || i === secondPress;
      const before = mc.getVelocity().y;
      mc.tick(DT, { ...IDLE, jumpPressed: pressed, jumpHeld: pressed }, world);
      impulses += mc.getVelocity().y > before + 1 ? 1 : 0;
    }
    expect(impulses).toBe(1);
  });

  it.each([0, 10])('autobhop takes off as soon as a ramp runs out onto a %i degree floor', (floorDeg) => {
    const world = boxWorld(slab(55, 20, -1), slab(floorDeg, 60, 1));
    const mc = new MovementController();
    mc.reset(new Vector3(-3, Math.tan(MathUtils.degToRad(55)) * 3 + 0.3, 60), 0);
    mc.setVelocity(new Vector3(0, 0, -8));

    let touched = -1;
    let jumped = -1;
    for (let i = 0; i < 300 && jumped < 0; i += 1) {
      mc.tick(DT, { ...IDLE, jumpHeld: true }, world);
      const floor = world.queryGround(mc.getFeetPosition(), mc.capsule, 0.02);
      if (touched < 0 && floor && floor.slopeAngleDeg < 30) {
        touched = i;
      }
      if (touched >= 0 && mc.getVelocity().y > 4) {
        jumped = i;
      }
    }
    expect(touched).toBeGreaterThan(0);
    expect(jumped - touched).toBeGreaterThanOrEqual(0);
    expect(jumped - touched).toBeLessThanOrEqual(1);
  });
});

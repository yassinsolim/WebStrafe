import { describe, it, expect } from 'vitest';
import { Recoil, RECOIL_PROFILES, RECOIL_TUNING } from './Recoil';

const DEG = Math.PI / 180;

describe('Recoil', () => {
  it('a deagle kick shows up in the aim after the next tick, always up', () => {
    for (const seed of [0.0, 0.25, 0.5, 0.75, 1.0]) {
      const recoil = new Recoil(() => seed);
      recoil.kick(RECOIL_PROFILES.deagle);
      recoil.tick(1 / 128); // the punch integrates the kick velocity
      const angles = recoil.getAimOffset();
      // pitch is up in radians, scaled by weapon_recoil_scale
      expect(angles.pitch).toBeGreaterThan(0);
      // magnitude: 48.2 +- 18 deg/s * scale 2
      expect(angles.pitch).toBeLessThan((48.2 + 18) * RECOIL_TUNING.recoilScale * DEG);
    }
  });

  it('the punch decays to zero and the view settles back', () => {
    const recoil = new Recoil(() => 0.5);
    recoil.kick(RECOIL_PROFILES.awp);
    expect(recoil.isSettled()).toBe(false);
    for (let i = 0; i < 600; i++) recoil.tick(1 / 128);
    expect(recoil.isSettled()).toBe(true);
    expect(recoil.getAimOffset().pitch).toBeCloseTo(0, 6);
    expect(recoil.getViewOffset().pitch).toBeCloseTo(0, 6);
  });

  it('the camera shows less than the bullets: view tracking is a share', () => {
    const recoil = new Recoil(() => 0.5);
    recoil.kick(RECOIL_PROFILES.awp);
    // mid-decay: the extra view kick has died off, the punch is what is left
    for (let i = 0; i < 20; i++) recoil.tick(1 / 128);
    const aim = Math.abs(recoil.getAimOffset().pitch);
    const view = Math.abs(recoil.getViewOffset().pitch);
    expect(aim).toBeGreaterThan(0);
    // view = viewPunch + punch * scale * tracking, tracking 0.45: under the bullet punch
    expect(view).toBeLessThan(aim);
  });

  it('the aim offset climbs while the punch velocity is still high, then falls', () => {
    const recoil = new Recoil(() => 0.5);
    recoil.kick(RECOIL_PROFILES.awp);
    let peak = 0;
    for (let i = 0; i < 128; i++) {
      recoil.tick(1 / 128);
      peak = Math.max(peak, recoil.getAimOffset().pitch);
    }
    expect(peak).toBeGreaterThan(0);
    // a second later it has fallen most of the way back
    for (let i = 0; i < 128; i++) recoil.tick(1 / 128);
    expect(recoil.getAimOffset().pitch).toBeLessThan(peak / 2);
  });

  it('spraying keeps a sustained climb: each shot adds on top of what is left', () => {
    const recoil = new Recoil(() => 0.5);
    recoil.kick(RECOIL_PROFILES.deagle);
    recoil.tick(0.1);
    const first = recoil.getAimOffset().pitch;
    for (let i = 0; i < 5; i++) {
      recoil.kick(RECOIL_PROFILES.deagle);
      recoil.tick(0.05);
    }
    expect(recoil.getAimOffset().pitch).toBeGreaterThan(first * 1.5);
    // reset puts everything back to zero
    recoil.reset();
    expect(recoil.isSettled()).toBe(true);
  });

  it('a zero-length tick changes nothing', () => {
    const recoil = new Recoil(() => 0.5);
    recoil.kick(RECOIL_PROFILES.deagle);
    const before = recoil.getAimOffset();
    recoil.tick(0);
    expect(recoil.getAimOffset()).toEqual(before);
  });
});

import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { solveTwoBone } from '../ik';

describe('solveTwoBone with the pole on the root-target line', () => {
  const lenA = 0.3;
  const lenB = 0.26;
  const directions: [string, Vector3][] = [
    ['level', new Vector3(0, 0, -1)],
    ['slanted down', new Vector3(0.2, -0.6, -0.7)],
    ['slanted up', new Vector3(-0.3, 0.7, -0.4)],
    ['straight down', new Vector3(0, -1, 0)],
  ];

  for (const [name, dir] of directions) {
    it(`keeps both bone lengths for a ${name} arm`, () => {
      const root = new Vector3(0.19, -0.28, 0.12);
      const unit = dir.clone().normalize();
      const target = root.clone().addScaledVector(unit, 0.4);
      const pole = root.clone().addScaledVector(unit, 0.9);
      const elbow = new Vector3();
      const wrist = new Vector3();
      expect(solveTwoBone(root, target, pole, lenA, lenB, elbow, wrist)).toBe(true);
      expect(wrist.distanceTo(target)).toBeLessThan(1e-5);
      expect(elbow.distanceTo(root)).toBeCloseTo(lenA, 5);
      expect(elbow.distanceTo(wrist)).toBeCloseTo(lenB, 5);
    });
  }
});

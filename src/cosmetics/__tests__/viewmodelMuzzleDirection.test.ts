import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ViewmodelRenderer } from '../ViewmodelRenderer';

const camera = new PerspectiveCamera();
const still = new Vector3();
const noLook = { x: 0, y: 0 };
const DT = 1 / 60;

/** where the muzzle points in camera space: +x right, +y up, -z ahead */
function muzzle(viewmodel: ViewmodelRenderer): Vector3 {
  return new Vector3(0, 0, -1).applyEuler(viewmodel.motionRot);
}

describe('viewmodel muzzle direction', () => {
  it.each(['deagle', 'awp'] as const)('the %s muzzle rises when it fires', (weapon) => {
    const viewmodel = new ViewmodelRenderer(68, 16 / 9);
    viewmodel.setFirearm(weapon);
    viewmodel.addFireKick(weapon);
    viewmodel.update(DT, camera, still, noLook, true);
    expect(muzzle(viewmodel).y).toBeGreaterThan(0.02);
  });

  it('the muzzle drops while running', () => {
    const viewmodel = new ViewmodelRenderer(68, 16 / 9);
    viewmodel.setFirearm('deagle');
    let sum = 0;
    // a whole number of seconds after the blend, so the walk bob averages out
    for (let i = 0; i < 360; i += 1) {
      viewmodel.update(DT, camera, new Vector3(0, 0, -6.35), noLook, true);
      if (i >= 120) sum += muzzle(viewmodel).y;
    }
    expect(sum / 240).toBeLessThan(-0.005);
  });

  it('the weapon lags behind a turn in both position and yaw', () => {
    const viewmodel = new ViewmodelRenderer(68, 16 / 9);
    viewmodel.setFirearm('deagle');
    for (let i = 0; i < 10; i += 1) viewmodel.update(DT, camera, still, { x: 60, y: 0 }, true);
    // the view turns right, so the gun trails to the left
    expect(viewmodel.motionPos.x).toBeLessThan(0);
    expect(muzzle(viewmodel).x).toBeLessThan(0);
  });
});

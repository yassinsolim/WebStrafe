import { describe, it, expect } from 'vitest';
import { runMovementAcceptanceDiagnostics } from './MovementAcceptanceDiagnostics';

/**
 * The three acceptance runs the movement test scene shows. The gates are wide
 * (these are regression alarms, not unit-level promises), but each one catches
 * a real class of movement bug: autobhop losing speed, the air cap not
 * applying, or surf ramps killing momentum.
 */
describe('movement acceptance diagnostics', () => {
  it('bunnyhopping up a flat ramp keeps the speed coming', () => {
    const { bunnyhopSpeed } = runMovementAcceptanceDiagnostics();
    expect(bunnyhopSpeed).toBeGreaterThan(8); // m/s after 240 ticks of strafing
  });

  it('air strafing beats standing still in the air', () => {
    const { airStrafeGain } = runMovementAcceptanceDiagnostics();
    expect(airStrafeGain).toBeGreaterThan(0.5);
  });

  it('surfing a 55 degree ramp carries speed along it', () => {
    const { surfSpeed } = runMovementAcceptanceDiagnostics();
    expect(surfSpeed).toBeGreaterThan(6);
  });
});

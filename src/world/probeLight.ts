import { SH9Sample, type SH9ProbeField } from './sh9Probes';

/** time constant of the easing: a surfer at 35 m/s crosses a probe cell in about a tenth of a second */
const SETTLE_S = 0.09;
/** a longer step than this in one frame is a respawn, the light is there at once */
const JUMP_M = 6;

interface Point {
  x: number;
  y: number;
  z: number;
}

/** the baked light around something that moves, eased so crossing a shadow at speed never pops */
export class ProbeLight {
  readonly current = new SH9Sample();
  private readonly target = new SH9Sample();
  private readonly last = { x: 0, y: 0, z: 0 };
  private started = false;

  follow(field: SH9ProbeField, position: Point, dt: number): SH9Sample {
    const { current, target, last } = this;
    field.sample(position, target);
    const jumped = Math.hypot(position.x - last.x, position.y - last.y, position.z - last.z) > JUMP_M;
    const share = this.started && !jumped ? 1 - Math.exp(-Math.max(0, dt) / SETTLE_S) : 1;
    for (let i = 0; i < 27; i += 1) current.coefficients[i] += (target.coefficients[i] - current.coefficients[i]) * share;
    current.sunVisibility += (target.sunVisibility - current.sunVisibility) * share;
    last.x = position.x;
    last.y = position.y;
    last.z = position.z;
    this.started = true;
    return current;
  }

  /** the next call takes the light as it is, for a new map */
  reset(): void {
    this.started = false;
  }
}

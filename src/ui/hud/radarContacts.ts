/** how often the radar looks for players, ms */
const LOOK_INTERVAL_MS = 200;
/** a lost contact stays at its last seen spot and fades over this long */
export const CONTACT_FADE_MS = 1400;

export interface RadarTarget {
  id: string;
  position: readonly [number, number, number];
  alive: boolean;
}

export interface RadarContact {
  id: string;
  x: number;
  z: number;
  seenAtMs: number;
}

/**
 * who the radar may show: only players the local player sees right now, plus a
 * short fade at the last seen spot. nobody behind a wall ever gets on it.
 */
export class RadarContacts {
  private readonly contacts = new Map<string, RadarContact>();
  private nextLookAtMs = 0;

  public update(
    nowMs: number,
    targets: readonly RadarTarget[],
    canSee: (target: RadarTarget) => boolean,
  ): ReadonlyMap<string, RadarContact> {
    if (nowMs >= this.nextLookAtMs) {
      this.nextLookAtMs = nowMs + LOOK_INTERVAL_MS;
      const alive = new Set<string>();
      for (const target of targets) {
        if (!target.alive) continue;
        alive.add(target.id);
        if (!canSee(target)) continue;
        this.contacts.set(target.id, {
          id: target.id,
          x: target.position[0],
          z: target.position[2],
          seenAtMs: nowMs,
        });
      }
      for (const [id, contact] of this.contacts) {
        if (!alive.has(id) || nowMs - contact.seenAtMs > CONTACT_FADE_MS) this.contacts.delete(id);
      }
    }
    return this.contacts;
  }

  public clear(): void {
    this.contacts.clear();
    this.nextLookAtMs = 0;
  }
}

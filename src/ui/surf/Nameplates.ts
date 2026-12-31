import './surf.css';
import { Vector3, type Camera } from 'three';

export interface NameplateSource {
  id: string;
  position: Vector3;
}

export interface NameplateInfo {
  name: string;
  /** undefined for transports that don't carry the flag */
  pvp?: boolean;
  isBot?: boolean;
}

const HEAD_HEIGHT = 2.05;
const MAX_DISTANCE = 90;
const PLATE_GAP = 3;
/** how fast a plate slides to its place in a stack, per second */
const LIFT_RATE = 14;

/** a plate on screen: bottom centre and size, in px */
export interface PlateBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * how far up each plate has to move so none cover each other. `boxes` go from
 * the nearest player to the farthest: the nearest plates stay over their heads
 */
export function stackPlates(boxes: readonly PlateBox[]): number[] {
  const lifts: number[] = [];
  boxes.forEach((box, i) => {
    let y = box.y;
    for (let moved = true; moved;) {
      moved = false;
      for (let j = 0; j < i; j += 1) {
        const other = boxes[j];
        const bottom = other.y - lifts[j];
        if (
          Math.abs(box.x - other.x) < (box.width + other.width) / 2 + PLATE_GAP
          && y > bottom - other.height - PLATE_GAP
          && y - box.height < bottom + PLATE_GAP
        ) {
          y = bottom - other.height - PLATE_GAP;
          moved = true;
        }
      }
    }
    lifts.push(box.y - y);
  });
  return lifts;
}

interface Plate {
  el: HTMLDivElement;
  name: HTMLSpanElement;
  mode: HTMLSpanElement;
  key: string;
  /** unscaled size, measured when the text changes */
  width: number;
  height: number;
  /** px it sits above its head point right now, null when it was off screen */
  lift: number | null;
}

/**
 * dom nameplates over remote players with their pvp state, projected from the
 * poses the remote renderer actually drew this frame. plates that would cover
 * each other stack up instead.
 */
export class Nameplates {
  readonly root: HTMLDivElement;
  private readonly plates = new Map<string, Plate>();
  private readonly shown: (PlateBox & { plate: Plate; distance: number; scale: number })[] = [];
  private readonly scratch = new Vector3();
  private lastUpdateMs = 0;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'surf-nameplates';
    parent.appendChild(this.root);
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  update(
    camera: Camera,
    players: readonly NameplateSource[],
    info: (id: string) => NameplateInfo | null,
    width: number,
    height: number,
  ): void {
    const now = performance.now();
    const slide = 1 - Math.exp((-LIFT_RATE * (now - this.lastUpdateMs)) / 1000);
    this.lastUpdateMs = now;
    const { shown } = this;
    shown.length = 0;
    // the camera moved this frame and three only refreshes its matrices when it draws
    camera.updateMatrixWorld();
    const seen = new Set<string>();
    for (const p of players) {
      const meta = info(p.id);
      if (!meta) continue;
      seen.add(p.id);
      const plate = this.plate(p.id);
      const key = `${meta.name}|${meta.pvp}|${meta.isBot}`;
      if (key !== plate.key) {
        plate.key = key;
        plate.name.textContent = meta.name;
        const known = meta.pvp !== undefined || meta.isBot;
        plate.mode.hidden = !known;
        plate.mode.textContent = meta.isBot ? 'BOT' : meta.pvp ? 'PVP' : 'PEACEFUL';
        plate.el.classList.toggle('is-pvp', meta.isBot === true || meta.pvp === true);
        plate.el.classList.toggle('is-peaceful', !meta.isBot && meta.pvp === false);
        plate.width = 0;
      }
      this.scratch.copy(p.position);
      this.scratch.y += HEAD_HEIGHT;
      const distance = this.scratch.distanceTo(camera.position);
      this.scratch.project(camera);
      const onScreen = this.scratch.z > -1 && this.scratch.z < 1
        && Math.abs(this.scratch.x) < 1.1 && Math.abs(this.scratch.y) < 1.1
        && distance < MAX_DISTANCE;
      plate.el.hidden = !onScreen;
      if (!onScreen) {
        plate.lift = null;
        continue;
      }
      if (plate.width === 0) {
        plate.width = plate.el.offsetWidth;
        plate.height = plate.el.offsetHeight;
      }
      const scale = Math.max(0.7, Math.min(1.1, 14 / Math.max(distance, 1)));
      shown.push({
        plate,
        distance,
        scale,
        x: (this.scratch.x * 0.5 + 0.5) * width,
        y: (-this.scratch.y * 0.5 + 0.5) * height,
        width: plate.width * scale,
        height: plate.height * scale,
      });
    }
    shown.sort((a, b) => a.distance - b.distance);
    stackPlates(shown).forEach((target, i) => {
      const { plate, x, y, scale } = shown[i];
      plate.lift = plate.lift === null ? target : plate.lift + (target - plate.lift) * slide;
      plate.el.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${(y - plate.lift).toFixed(1)}px) scale(${scale.toFixed(2)})`;
    });
    for (const [id, plate] of this.plates) {
      if (!seen.has(id)) {
        plate.el.remove();
        this.plates.delete(id);
      }
    }
  }

  clear(): void {
    for (const plate of this.plates.values()) plate.el.remove();
    this.plates.clear();
  }

  private plate(id: string) {
    let plate = this.plates.get(id);
    if (!plate) {
      const el = document.createElement('div');
      el.className = 'surf-nameplate';
      const name = document.createElement('span');
      const mode = document.createElement('span');
      mode.className = 'surf-nameplate-mode';
      el.append(name, mode);
      this.root.appendChild(el);
      plate = { el, name, mode, key: '', width: 0, height: 0, lift: null };
      this.plates.set(id, plate);
    }
    return plate;
  }
}

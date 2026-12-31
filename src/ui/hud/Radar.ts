import type { BufferGeometry } from 'three';
import { CONTACT_FADE_MS, RadarContacts, type RadarTarget } from './radarContacts';

/** css pixels per metre on the radar */
const SCALE = 3.1;
/** the plan is drawn finer than it is shown so it stays sharp while it turns */
const OVERSAMPLE = 2;
const MAX_CANVAS = 2048;
/** surfaces flatter than this count as ground or a wall top */
const FLAT_NORMAL = 0.6;
/** metres above the main floor where the plan reaches its brightest tone */
const HIGH = 6;

export interface RadarFrame {
  nowMs: number;
  position: { x: number; z: number };
  yawRad: number;
  targets: readonly RadarTarget[];
  canSee: (target: RadarTarget) => boolean;
}

/**
 * top left plan of the arena, turned so the view direction is up. the plan is
 * drawn once per map from the collision mesh, frames only move css transforms.
 */
export class Radar {
  readonly root: HTMLDivElement;
  private readonly turn: HTMLDivElement;
  private readonly contacts = new RadarContacts();
  private readonly dots = new Map<string, HTMLElement>();
  private plan: HTMLCanvasElement | null = null;
  private visible = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud-radar';
    this.root.hidden = true;
    this.turn = document.createElement('div');
    this.turn.className = 'hud-radar-turn';
    const you = document.createElement('i');
    you.className = 'hud-radar-you';
    this.root.append(this.turn, you);
    parent.appendChild(this.root);
  }

  /** null for maps without a radar */
  setPlan(geometry: BufferGeometry | null): void {
    this.plan?.remove();
    this.plan = geometry ? drawPlan(geometry) : null;
    if (this.plan) this.turn.prepend(this.plan);
    this.clear();
  }

  hasPlan(): boolean {
    return this.plan !== null;
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.root.hidden = !visible;
    if (!visible) this.clear();
  }

  update(frame: RadarFrame): void {
    if (!this.visible || !this.plan) return;
    const { x, z } = frame.position;
    this.turn.style.transform = `rotate(${frame.yawRad.toFixed(4)}rad) translate(${(-x * SCALE).toFixed(2)}px, ${(-z * SCALE).toFixed(2)}px)`;
    const contacts = this.contacts.update(frame.nowMs, frame.targets, frame.canSee);
    for (const [id, dot] of this.dots) {
      if (contacts.has(id)) continue;
      dot.remove();
      this.dots.delete(id);
    }
    for (const contact of contacts.values()) {
      let dot = this.dots.get(contact.id);
      if (!dot) {
        dot = document.createElement('i');
        dot.className = 'hud-radar-dot';
        this.turn.appendChild(dot);
        this.dots.set(contact.id, dot);
      }
      dot.style.transform = `translate(${(contact.x * SCALE).toFixed(1)}px, ${(contact.z * SCALE).toFixed(1)}px)`;
      dot.style.opacity = Math.max(0, 1 - (frame.nowMs - contact.seenAtMs) / CONTACT_FADE_MS).toFixed(2);
    }
  }

  private clear(): void {
    this.contacts.clear();
    for (const dot of this.dots.values()) dot.remove();
    this.dots.clear();
  }
}

/** flat surfaces from above, low to high, lighter the higher they are */
function drawPlan(geometry: BufferGeometry): HTMLCanvasElement | null {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const faces: Array<{ y: number; area: number; p: [number, number, number, number, number, number] }> = [];
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i + 2 < count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
    const [ax, ay, az] = [position.getX(a), position.getY(a), position.getZ(a)];
    const [bx, by, bz] = [position.getX(b), position.getY(b), position.getZ(b)];
    const [cx, cy, cz] = [position.getX(c), position.getY(c), position.getZ(c)];
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-8 || ny / length < FLAT_NORMAL) continue;
    faces.push({ y: Math.max(ay, by, cy), area: ny / 2, p: [ax, az, bx, bz, cx, cz] });
    minX = Math.min(minX, ax, bx, cx);
    maxX = Math.max(maxX, ax, bx, cx);
    minZ = Math.min(minZ, az, bz, cz);
    maxZ = Math.max(maxZ, az, bz, cz);
  }
  if (faces.length === 0) return null;
  faces.sort((a, b) => a.y - b.y);
  const floor = mainFloor(faces);

  const width = maxX - minX;
  const depth = maxZ - minZ;
  const density = Math.min(SCALE * OVERSAMPLE, MAX_CANVAS / Math.max(width, depth));
  const canvas = document.createElement('canvas');
  canvas.className = 'hud-radar-plan';
  canvas.width = Math.ceil(width * density);
  canvas.height = Math.ceil(depth * density);
  canvas.style.width = `${width * SCALE}px`;
  canvas.style.height = `${depth * SCALE}px`;
  canvas.style.left = `${minX * SCALE}px`;
  canvas.style.top = `${minZ * SCALE}px`;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.lineWidth = 1;
  for (const { y, p } of faces) {
    const level = Math.min(1, Math.max(0, (y - floor) / HIGH));
    const tone = Math.round(74 + 116 * Math.sqrt(level));
    context.fillStyle = `rgb(${tone}, ${tone + 4}, ${tone + 8})`;
    // the stroke closes the hairline seams between neighbouring triangles
    context.strokeStyle = context.fillStyle;
    context.beginPath();
    context.moveTo((p[0] - minX) * density, (p[1] - minZ) * density);
    context.lineTo((p[2] - minX) * density, (p[3] - minZ) * density);
    context.lineTo((p[4] - minX) * density, (p[5] - minZ) * density);
    context.closePath();
    context.fill();
    context.stroke();
  }
  return canvas;
}

/** height of the half metre band with the most walkable area */
function mainFloor(faces: ReadonlyArray<{ y: number; area: number }>): number {
  const bands = new Map<number, number>();
  for (const { y, area } of faces) {
    const band = Math.round(y * 2) / 2;
    bands.set(band, (bands.get(band) ?? 0) + area);
  }
  let best = 0;
  let bestArea = -1;
  for (const [band, area] of bands) {
    if (area > bestArea) {
      best = band;
      bestArea = area;
    }
  }
  return best;
}

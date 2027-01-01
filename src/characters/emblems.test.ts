import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMBLEMS, type EmblemId } from './catalog';
import { EMBLEM_PATHS, drawEmblem, emblemSvgMarkup } from './emblems';

/** node has no canvas: record the path strings handed to the (stubbed) Path2D */
let constructed: string[] = [];
class FakePath2D {
  readonly d: string;
  constructor(d?: string) { this.d = d ?? ''; constructed.push(this.d); }
  // used only to prove the instance the module fills is the same shape
  getPointAtLength() { return { x: 0, y: 0 }; }
}

/** every id except the 'none' placeholder, which has no filled path */
const shapeIds = EMBLEMS.filter((id): id is Exclude<EmblemId, 'none'> => id !== 'none');

describe('EMBLEM_PATHS coverage', () => {
  beforeEach(() => { constructed = []; vi.stubGlobal('Path2D', FakePath2D); });
  it('defines a path for every emblem id except none', () => {
    expect(shapeIds).not.toContain('none');
    for (const id of shapeIds) {
      expect(EMBLEM_PATHS[id], id).toEqual(expect.stringMatching(/\S/));
    }
    expect(Object.keys(EMBLEM_PATHS)).toHaveLength(EMBLEMS.length - 1);
  });

  it('keeps every path inside the documented 100x100 box and using nonzero fill commands', () => {
    for (const id of shapeIds) {
      const path = EMBLEM_PATHS[id];
      // uppercase M/L/C/A/H/Z commands only: no fill-rule dependent even-odd tricks
      expect(path, id).toMatch(/^[MLCAHZ][^a-z]*$/);
      // all coordinates stay in the 0..100 box (arc radii fit too)
      for (const n of path.match(/-?\d+\.?\d*/g) ?? []) {
        expect(Number(n), `${id}: ${n}`).toBeLessThanOrEqual(100);
        expect(Number(n), `${id}: ${n}`).toBeGreaterThanOrEqual(0);
      }
      // every path is anchored: starts with a moveto
      expect(path.startsWith('M'), id).toBe(true);
    }
  });
});

describe('emblemSvgMarkup', () => {
  it('renders a filled path for a real emblem and exposes the 100x100 viewBox', () => {
    const svg = emblemSvgMarkup('crown', '#ff0000');
    expect(svg).toContain('viewBox="0 0 100 100"');
    expect(svg).toContain(`d="${EMBLEM_PATHS.crown}"`);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('aria-hidden="true"');
  });

  it('uses the default class name unless overridden', () => {
    expect(emblemSvgMarkup('star', '#000')).toContain('class="cz-emblem-svg"');
    expect(emblemSvgMarkup('star', '#000', 'custom')).toContain('class="custom"');
  });

  it('draws a crossed-out placeholder for none instead of a filled emblem', () => {
    const svg = emblemSvgMarkup('none', '#fff');
    expect(svg).not.toContain('fill="#fff"');
    expect(svg).toContain('M20 20 L80 80');
    expect(svg).toContain('opacity="0.35"');
  });
});

describe('drawEmblem', () => {
  beforeEach(() => vi.stubGlobal('Path2D', FakePath2D));
  /** minimal recording stub for the parts of the 2d context we use */
  const recordingContext = () => {
    const ops: Array<{ op: string; args: unknown[] }> = [];
    const ctx = {
      save: () => ops.push({ op: 'save', args: [] }),
      restore: () => ops.push({ op: 'restore', args: [] }),
      translate: (x: number, y: number) => ops.push({ op: 'translate', args: [x, y] }),
      scale: (x: number, y: number) => ops.push({ op: 'scale', args: [x, y] }),
      set fillStyle(v: string) { ops.push({ op: 'fillStyle', args: [v] }); },
      fill: (p: Path2D) => ops.push({ op: 'fill', args: [p] }),
    } as unknown as CanvasRenderingContext2D;
    return { ctx, ops };
  };

  it('centers, scales and fills the path at the requested size and color', () => {
    const { ctx, ops } = recordingContext();
    drawEmblem(ctx, 'hex', 200, 150, 40, '#123456');
    expect(ops.map((o) => o.op)).toEqual(['save', 'translate', 'scale', 'fillStyle', 'fill', 'restore']);
    expect(ops[1].args).toEqual([180, 130]); // cx - size/2, cy - size/2
    expect(ops[2].args).toEqual([0.4, 0.4]); // size/100 on both axes
    expect(ops[3].args).toEqual(['#123456']);
    // Path2D is constructed with the exact same path data the svg thumbnail shows
    expect(constructed).toContain(EMBLEM_PATHS.hex);
  });

  it('is a no-op for the none emblem (no canvas state touched)', () => {
    const { ctx, ops } = recordingContext();
    drawEmblem(ctx, 'none', 0, 0, 50, '#fff');
    expect(ops).toEqual([]);
  });
});

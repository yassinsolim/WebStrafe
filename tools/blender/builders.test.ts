import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const maps = path.resolve(here, '../../public/maps');

type Vec = [number, number, number];
interface Probe {
  meta: Record<string, Record<string, unknown>>;
  ochrecut: Record<string, Vec[][]>;
  vantaRamp: Vec[];
  armor: { name: string; volume: number; slivers: number; closed: boolean }[];
}

/** $BLENDER, blender on the path, or a default install */
function findBlender(): string | undefined {
  const root = 'C:\\Program Files\\Blender Foundation';
  const installs = existsSync(root) ? readdirSync(root).sort().reverse().map((d) => path.join(root, d, 'blender.exe')) : [];
  return [process.env.BLENDER, 'blender', '/Applications/Blender.app/Contents/MacOS/Blender', ...installs]
    .find((exe) => exe && spawnSync(exe, ['--version'], { stdio: 'ignore' }).status === 0);
}

const blender = findBlender();

const range = (shell: Vec[], axis: number) => {
  const v = shell.map((p) => p[axis]);
  return { min: Math.min(...v), max: Math.max(...v), mid: (Math.min(...v) + Math.max(...v)) / 2 };
};

// ci has no blender, this runs where the assets are built
describe.skipIf(!blender)('blender builders', () => {
  let work: string;
  let probe: Probe;

  beforeAll(() => {
    work = mkdtempSync(path.join(tmpdir(), 'webstrafe-builders-'));
    const out = path.join(work, 'probe.json');
    execFileSync(blender!, ['-b', '--factory-startup', '--python-exit-code', '1', '-P', path.join(here, 'builder_probe.py'), '--', out, work],
      { stdio: 'pipe', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
    probe = JSON.parse(readFileSync(out, 'utf8')) as Probe;
  }, 180_000);

  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it('write the meta the shipped maps have', () => {
    for (const [id, meta] of Object.entries(probe.meta)) {
      const { environment: _baked, ...shipped } = JSON.parse(readFileSync(path.join(maps, id, 'meta.json'), 'utf8')) as Record<string, unknown>;
      expect(meta, id).toEqual(shipped);
    }
  });

  it('ochrecut: both stairs of a nest have their rail on the arena side', () => {
    for (const side of ['cover_a', 'cover_b']) {
      const rails = probe.ochrecut[`${side}/steel_dark`].filter((s) => range(s, 0).max - range(s, 0).min > 7);
      expect(rails).toHaveLength(2);
      // behind the spawns and outside the platform there is only the stairs
      const steps = probe.ochrecut[`${side}/limestone`].filter((s) => Math.abs(range(s, 0).mid) > 6.2 && Math.abs(range(s, 1).mid) > 56);
      expect(steps).toHaveLength(24);
      const stairs = Math.abs(range(steps.flat(), 1).mid);
      for (const rail of rails) expect(Math.abs(range(rail, 1).mid)).toBeLessThan(stairs - 1);
    }
  });

  it('vanta: ramps have no neon wash on the foot and the ridge', () => {
    // the probe paints with magenta, so a wash pulls green under red. row 20 is just above the dark foot
    const wash = ([r, g, b]: Vec) => (r + b) / 2 - g;
    const plain = wash(probe.vantaRamp[200]);
    expect(wash(probe.vantaRamp[20])).toBeLessThan(plain + 0.03);
    // the seam between two panels keeps its line
    expect(wash(probe.vantaRamp[256])).toBeGreaterThan(plain + 0.2);
  });

  it('armor: no piece is built and mirrored on top of itself', () => {
    const names = probe.armor.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['vector.chest.strap_l', 'vector.chest.strap_r', 'anvil.helmet.crest_l', 'anvil.helmet.crest_r']));
    expect(names.filter((n) => n.split('.').length !== 3)).toEqual([]);
  });

  it('armor: the scabbard faces outwards and keeps its bevel', () => {
    const lofts = probe.armor.filter((p) => /scabbard($|_band|_light)/.test(p.name));
    expect(lofts).toHaveLength(5);
    for (const p of lofts) {
      expect(p.closed, p.name).toBe(true);
      expect(p.volume, p.name).toBeGreaterThan(0);
      expect(p.slivers, p.name).toBe(0);
    }
  });
});

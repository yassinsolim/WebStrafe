// loads maps one after another in a single page and prints what stays in memory:
// three's live geometry/texture/program counts and the js heap after a forced gc.
// serve a VITE_DEV_TOOLS=true build first.
//   PLAYWRIGHT_MODULE=... CHROME=... node tools/qa/map-switch-memory.mjs <base url> <out.json> [rounds] [map ...]
// exits 1 when geometries or textures still grow between the first and the last visit of a map.
import { writeFileSync } from 'node:fs';

const [base, out, roundsArg = '3', ...mapArgs] = process.argv.slice(2);
const maps = mapArgs.length > 0 ? mapArgs : ['surf_prismline', 'surf_cascade', 'aim_ochrecut'];
const rounds = Number(roundsArg);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME || undefined,
  args: ['--ignore-gpu-blocklist', '--enable-gpu'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = new Set();
page.on('pageerror', (err) => errors.add(err.message.slice(0, 200)));
const cdp = await page.context().newCDPSession(page);
const settle = () => page.waitForTimeout(3000);

await page.goto(`${base}/?shot=${maps[0]}&qa=1&quality=high&adaptive=0`, { timeout: 90000 });
await page.waitForFunction(() => window.__qa && window.__shotReady, null, { timeout: 120000 });

const rows = [];
for (let round = 1; round <= rounds; round += 1) {
  for (const map of maps) {
    if (rows.length > 0) await page.evaluate((id) => window.__qa.playMap(id), map);
    await settle();
    await cdp.send('HeapProfiler.collectGarbage');
    const row = await page.evaluate(() => {
      const { memory, programs, render } = window.__webstrafe.renderer.info;
      return {
        geometries: memory.geometries,
        textures: memory.textures,
        programs: programs.length,
        calls: render.calls,
        heapMb: Math.round(performance.memory.usedJSHeapSize / 1e5) / 10,
      };
    });
    rows.push({ round, map, ...row });
    console.log(`round ${round} ${map.padEnd(20)} geometries ${row.geometries}  textures ${row.textures}  programs ${row.programs}  heap ${row.heapMb} MB`);
  }
}
const renderer = await page.evaluate(() => {
  const gl = window.__webstrafe.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
});
await browser.close();

// round 1 still loads things on demand, so growth is measured from round 2 on
const growth = maps.map((map) => {
  const visits = rows.filter((row) => row.map === map && row.round >= Math.min(2, rounds));
  const first = visits[0];
  const last = visits[visits.length - 1];
  return { map, geometries: last.geometries - first.geometries, textures: last.textures - first.textures, heapMb: Math.round((last.heapMb - first.heapMb) * 10) / 10 };
});
writeFileSync(out, JSON.stringify({ renderer, rows, growth, errors: [...errors] }, null, 2));
console.log(renderer);
console.log(JSON.stringify(growth));
if (errors.size > 0) console.log('page errors:', [...errors]);
process.exitCode = growth.some((g) => g.geometries > 0 || g.textures > 0) ? 1 : 0;

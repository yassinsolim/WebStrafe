// frame time, gpu time, draw calls and triangles on the real gpu, in a headed browser.
//   VITE_DEV_TOOLS=true VITE_ENABLE_COMBAT=true npm run build, serve it, then:
//   PLAYWRIGHT_MODULE=... CHROME=... node tools/qa/gpu-bench.mjs <base> [--runs 3] [--seconds 8]
//     [--only name,name] [--quality high,medium] [--vsync] [--out report.json]
// every run is a fresh page at 1920x1080. without --vsync the browser draws as fast as it can.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

const [base, ...flags] = process.argv.slice(2);
if (!base) throw new Error('usage: node tools/qa/gpu-bench.mjs <base> [--runs n] [--seconds s] [--only a,b] [--quality high,medium] [--vsync] [--out file]');
const flag = (name, fallback) => (flags.includes(`--${name}`) ? flags[flags.indexOf(`--${name}`) + 1] : fallback);
const RUNS = Number(flag('runs', 3));
const SECONDS = Number(flag('seconds', 8));
const ONLY = flag('only', '').split(',').filter(Boolean);
const QUALITIES = flag('quality', 'high,medium').split(',');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

/** counts what a page draws: one record per animation frame. runs before any script of the page */
function instrument() {
  const TIME_ELAPSED_EXT = 0x88bf;
  const GPU_DISJOINT_EXT = 0x8fbb;
  const bench = { frames: [], recording: false, renderer: null, disjoint: 0 };
  window.__bench = bench;
  let frame = null;
  const contexts = new Set();

  const proto = WebGL2RenderingContext.prototype;
  const count = (name, vertexArg, instanceArg) => {
    const draw = proto[name];
    proto[name] = function counted(...args) {
      if (frame) {
        frame.calls += 1;
        if (args[0] === this.TRIANGLES) frame.triangles += (args[vertexArg] / 3) * (instanceArg ? args[instanceArg] : 1);
      }
      return draw.apply(this, args);
    };
  };
  count('drawArrays', 2);
  count('drawElements', 1);
  count('drawArraysInstanced', 2, 3);
  count('drawElementsInstanced', 1, 4);

  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function traced(type, ...rest) {
    const gl = getContext.call(this, type, ...rest);
    if (type === 'webgl2' && gl && ![...contexts].some((c) => c.gl === gl)) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (info) bench.renderer = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
      contexts.add({ gl, timer: gl.getExtension('EXT_disjoint_timer_query_webgl2'), pending: [] });
    }
    return gl;
  };

  const collect = (context) => {
    const { gl, pending } = context;
    while (pending.length > 0 && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { query, record } = pending.shift();
      record.gpuNs += gl.getQueryParameter(query, gl.QUERY_RESULT);
      record.queries -= 1;
      gl.deleteQuery(query);
    }
    if (context.timer && gl.getParameter(GPU_DISJOINT_EXT)) bench.disjoint += 1;
  };

  // callbacks of one frame share their timestamp, they land in one record
  const request = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => request((now) => {
    if (!bench.recording) {
      callback(now);
      return;
    }
    if (bench.frames.at(-1)?.at !== now) {
      for (const context of contexts) collect(context);
      bench.frames.push({ at: now, calls: 0, triangles: 0, cpuMs: 0, gpuNs: 0, queries: 0, timed: true });
    }
    const record = bench.frames.at(-1);
    const started = [];
    for (const { gl, timer, pending } of contexts) {
      if (!timer || gl.isContextLost()) continue;
      const query = gl.createQuery();
      gl.beginQuery(TIME_ELAPSED_EXT, query);
      record.queries += 1;
      started.push(() => { gl.endQuery(TIME_ELAPSED_EXT); pending.push({ query, record }); });
    }
    if (started.length === 0) record.timed = false;
    const from = performance.now();
    frame = record;
    try {
      callback(now);
    } finally {
      frame = null;
      record.cpuMs += performance.now() - from;
      for (const end of started) end();
    }
  });
}

const looks = {
  warden: { skin: 'warden', primary: '#2e3745', secondary: '#292e36', accent: '#38414a', finish: 'satin', emblem: 'none' },
  drifter: { skin: 'drifter', primary: '#504f35', secondary: '#6b5a40', accent: '#3f3d39', finish: 'satin', emblem: 'none' },
};

// what the player does while the clock runs, in the page
const drives = {
  /** fights the bots from 9 m with a shot every 1.6 s, every other one through the scope */
  combat() {
    const qa = window.__qa;
    let turn = 0;
    const attack = () => {
      const { players, weapon, alive } = qa.state();
      if (!alive) return;
      if (weapon !== 'awp') qa.equip('awp');
      const bots = players.filter((player) => player.id.startsWith('bot:'));
      const target = bots.find((player) => qa.canSee(player.id)) ?? bots[turn % bots.length];
      if (!target) return;
      for (let angle = 0; angle < 6.28 && !qa.canSee(target.id); angle += 0.52) {
        qa.teleport(target.pos[0] + Math.sin(angle) * 9, target.pos[1] + 0.05, target.pos[2] + Math.cos(angle) * 9, 0);
      }
      const scoped = turn % 2 === 1;
      if (qa.scoped() !== scoped) qa.scope();
      setTimeout(() => {
        qa.aimAt(target.id);
        const { ammo } = qa.state();
        qa.fire();
        // a build without VITE_ENABLE_COMBAT has no guns, its ammo never drops
        window.__shots = (window.__shots ?? 0) + (qa.canSee(target.id) && qa.state().ammo < ammo ? 1 : 0);
      }, 300);
      turn += 1;
    };
    attack();
    return setInterval(attack, 1600);
  },
  /** over the valley at surf speed, up again before the fall trigger under the stage */
  flight() {
    const qa = window.__qa;
    const launch = () => {
      qa.teleport(30, 20, -40, 0);
      qa.view(-55, -14);
      // the timer holds a player to walking speed until the run has started
      setTimeout(() => qa.launch(30, 9, -21), 100);
    };
    launch();
    return setInterval(launch, 2600);
  },
};

const scenes = [
  { name: 'menu-warden', look: looks.warden },
  { name: 'menu-drifter', look: looks.drifter },
  ...QUALITIES.flatMap((quality) => [
    { name: `ochrecut-combat-${quality}`, url: `shot=aim_ochrecut&weapon=awp&quality=${quality}`, drive: 'combat', bots: true },
    { name: `cascade-spawn-${quality}`, url: `shot=surf_cascade&weapon=knife&knife=karambit&quality=${quality}` },
    { name: `cascade-flight-${quality}`, url: `shot=surf_cascade&weapon=knife&knife=karambit&quality=${quality}`, drive: 'flight' },
  ]),
].filter((scene) => ONLY.length === 0 || ONLY.includes(scene.name));

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
const median = (values) => quantile([...values].sort((a, b) => a - b), 0.5);
const round = (value, digits = 2) => +value.toFixed(digits);

function summarize({ frames, disjoint }) {
  // the menu's stage skips refreshes of fast displays, only frames that drew count
  const drawn = frames.filter((frame) => frame.calls > 0);
  assert.ok(drawn.length > 30, `only ${drawn.length} frames drawn`);
  const times = drawn.slice(1).map((frame, i) => frame.at - drawn[i].at).sort((a, b) => a - b);
  const gpu = disjoint ? [] : drawn.filter((frame) => frame.timed && frame.queries === 0).map((frame) => frame.gpuNs / 1e6).sort((a, b) => a - b);
  const calls = drawn.map((frame) => frame.calls).sort((a, b) => a - b);
  const triangles = drawn.map((frame) => frame.triangles).sort((a, b) => a - b);
  const cpu = drawn.map((frame) => frame.cpuMs).sort((a, b) => a - b);
  return {
    frames: drawn.length,
    fps: round(1000 * times.length / times.reduce((a, b) => a + b, 0), 1),
    p50: round(quantile(times, 0.5)), p95: round(quantile(times, 0.95)), p99: round(quantile(times, 0.99)),
    over16: times.filter((ms) => ms > 1000 / 60 + 1).length,
    cpuP50: round(quantile(cpu, 0.5)),
    gpuP50: gpu.length ? round(quantile(gpu, 0.5)) : null, gpuP95: gpu.length ? round(quantile(gpu, 0.95)) : null,
    calls: quantile(calls, 0.5), callsMax: calls.at(-1),
    triangles: Math.round(quantile(triangles, 0.5)), trianglesMax: Math.round(triangles.at(-1)),
  };
}

const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.CHROME || undefined,
  args: [
    `--use-angle=${process.platform === 'win32' ? 'd3d11' : 'metal'}`, '--ignore-gpu-blocklist', '--mute-audio', '--window-position=0,0',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion',
    ...(flags.includes('--vsync') ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']),
  ],
});
const report = { base, date: new Date().toISOString(), viewport: '1920x1080', vsync: flags.includes('--vsync'), seconds: SECONDS, runs: RUNS, renderer: null, errors: [], scenes: [] };
try {
  for (const scene of scenes) {
    const runs = [];
    for (let run = 0; run < RUNS; run += 1) {
      const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      page.on('pageerror', (error) => report.errors.push(`${scene.name}: ${error.message.slice(0, 200)}`));
      await page.addInitScript(instrument);
      if (scene.look) await page.addInitScript((look) => localStorage.setItem('webstrafe:character:v1', JSON.stringify({ v: 1, look, saved: [] })), scene.look);
      const room = `bench${Date.now().toString(36)}`;
      await page.goto(scene.url ? `${base}/?${scene.url}&adaptive=0&qa=1&room=${room}` : base, { timeout: 60000 });
      if (scene.url) await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 90000 });
      if (scene.bots) await page.waitForFunction(() => window.__qa.state().players.some((player) => player.id.startsWith('bot:')), null, { timeout: 20000 });
      await page.bringToFront();
      await page.waitForTimeout(scene.url ? 3000 : 6000);
      if (scene.drive) await page.evaluate(`window.__drive = (${drives[scene.drive].toString().replace(/^\w+\(/, 'function (')})()`);
      await page.waitForTimeout(1500);
      const result = await page.evaluate(async (ms) => {
        const { __bench: bench } = window;
        bench.recording = true;
        await new Promise((resolve) => { setTimeout(resolve, ms); });
        // the last queries answer a few frames later
        const measured = bench.frames.length;
        await new Promise((resolve) => { setTimeout(resolve, 250); });
        bench.recording = false;
        return { frames: bench.frames.slice(0, measured), disjoint: bench.disjoint, renderer: bench.renderer, shots: window.__shots };
      }, SECONDS * 1000);
      report.renderer ??= result.renderer;
      if (scene.drive === 'combat') assert.ok(result.shots > 0, `${scene.name}: no shot was fired at a bot`);
      runs.push(summarize(result));
      await context.close();
    }
    const middle = Object.fromEntries(Object.keys(runs[0]).map((key) => [key, runs.some((run) => run[key] === null) ? null : median(runs.map((run) => run[key]))]));
    report.scenes.push({ name: scene.name, median: middle, runs });
    console.log(scene.name.padEnd(26), JSON.stringify(middle));
  }
} finally {
  await browser.close();
}
console.log(report.renderer, `errors: ${report.errors.length}`);
if (report.errors.length > 0) console.log([...new Set(report.errors)].join('\n'));
if (flag('out')) writeFileSync(flag('out'), `${JSON.stringify(report, null, 2)}\n`);

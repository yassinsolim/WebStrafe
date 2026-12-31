# Performance

The polish pass adds real-time lighting, bloom, AO, moving water, particles
and higher detail weapons, so performance is a requirement, not an afterthought.
This page lists the budgets, how each preset scales and the measured numbers.

## Budgets

| budget | limit | now | checked by |
|---|---|---|---|
| frame time p95, Balanced, typical laptop at 1080p | 16.7 ms (60 fps) | not measured on a laptop, see below | `tools/shots/fps.mjs` |
| frame time, Balanced, M5 at 1440p | median 4.2 ms, p99 8.3 ms | median 3.0 to 3.3 ms, p99 5.6 to 7.6 ms | `tools/shots/perf.mjs` |
| frame time, High, M5 at 1440p | median 8.3 ms (120 fps), p99 16.7 ms | median 6.1 to 6.7 ms, p99 12.8 to 14.3 ms | `tools/shots/perf.mjs` |
| draw calls per frame, standing at the spawn | 140 | 65 to 93, Cascade 130, Ochre Cut 128, Emberdrift 141 (**over**) | `calls` in `tools/shots/perf.mjs` |
| triangles per frame | 150k | 79k to 94k, Emberdrift 184k, Ochre Cut 604k, Cascade 728k (**over**) | `tris` in `tools/shots/perf.mjs` |
| map texture memory (scene, lightmap, wear and land, transcoded) | 16 MB, Cascade and Ochre Cut 144 MB | 12.9 to 14.3 MB, Cascade 121 MB, Ochre Cut 120 MB | `tools/assets/budgets.test.ts` |
| viewmodel texture memory (arms + both guns) | 12 MB | 10.4 MB | `tools/assets/budgets.test.ts` |
| map download, uncompressed | 8 MB, Cascade and Ochre Cut 16 MB | 1.2 to 5.6 MB, Cascade 13.5 MB, Ochre Cut 12.9 MB | `src/world/__tests__/BuiltMaps.test.ts` |
| viewmodel GLB download | 1.5 MB each | 1.0 to 1.3 MB | `tools/assets/budgets.test.ts` |

The spawn numbers are for Balanced. High draws 7 calls more. Cascade and Ochre Cut
carry scanned props, surveyed land and distant towns, which takes them four to
five times over the triangle budget (72k and 206k before they were rebuilt and
dressed). Distant trees and the land mesh are the largest group, the first place
to cut if a GPU run misses the frame time budget.

On maps with a light grid (`probes.bin`: Ochre Cut and Cascade) the viewmodel
takes its light from that grid, so its reflection probe is captured once per map
load instead of one side per frame and all six on a respawn. In flight over
Cascade the most expensive frame went from 738 draw calls and 4.46M triangles to
160 and 0.75M. Maps without a grid still pay for one 32 px view of the world per
frame while the player moves.

Every texture ships as KTX2 (ETC1S, UASTC for the Deagle's normal map), made
by `tools/assets/ktx2-textures.ts`. They transcode to ASTC, BC7 or ETC2 on the
GPU, which is about a quarter of the memory of the WebP images they replaced
(v2 used about 46 to 52 MB of decoded textures per map). The download grew by
0.2 to 0.4 MB per map, because ETC1S compresses less than WebP. On software GL
they transcode to plain RGBA, because a software rasterizer would decode
compressed blocks on every sample.

## Loading

What a slow link waits for, and in which order it gets the rest:

1. The menu: page, two scripts (app and three.js), styles and fonts, all from
   our own server. About 0.5 MB compressed.
2. Behind the menu (`streamAssets` in `src/app/GameApp.ts`), one after the
   other: the character you wear, the selected map, arms, knife and guns, then
   the other bodies and the knife sounds.
3. Play waits for the map only: scene, collision, lightmap and photo sky if it has one, taken over from
   the menu's prefetch when that already ran. `holdBackgroundDownloads`
   (`src/assets/download.ts`) stops everything else meanwhile. The arms and the
   weapon in hand come next and get 1.5 s before the map starts without them;
   they appear once they are there. Bodies of other players never block: a
   stand-in body plays until theirs arrives.

Every download retries with a growing pause and drops a connection that sends
nothing for 20 s. A texture whose transcoder worker died fails after 20 s
instead of holding its map forever.

**The content policy and KTX2.** The stock basis transcoder builds functions
from strings, which our `script-src` blocks. The worker then died silently and
maps stopped at 75%. `public/basis` holds a patched copy without them; after a
three.js update run `npx tsx tools/assets/basis-transcoder.ts`
(`src/assets/__tests__/textureTranscoder.test.ts` fails until then).

**The server** (`server/staticFiles.ts`) sends text, scripts, GLB and WASM with
brotli or gzip, compressed once per file version, plus an `ETag`. Hashed files
in `/assets/` are cached for good, other assets for an hour, the page and the
manifests are always revalidated. `X-Decoded-Length` gives the progress bar the
real size of a compressed file. A static host that publishes `dist` instead
needs its own compression for `.glb` and `.wasm`.

Measured in headless Chromium on the production server, empty cache, 300 ms
latency and 2 Mbps, with Prismline and the Karambit (26 December 2026, before
at `c6372de`). Runs differed by less than 0.3 s before and 0.6 s after:

| | Before | After |
| --- | ---: | ---: |
| Menu usable | 8.3 s, 1.70 MB | 3.3 to 3.5 s, 0.52 MB |
| Character in the menu | 99 s | 8.7 s |
| Play pressed at once: loading screen appears | 91 s | 0.4 s |
| Play pressed at once: map playable | never (stuck at 75%) | 10.4 to 10.8 s |
| Play pressed once the character shows | never | 9.4 s |
| Play pressed after 30 s in the menu | not measured | 2.1 s |
| Bytes until playable, Play pressed at once | 23.2 MB, still stuck | 2.10 MB |

At 1.6 Mbps a map opened at once is playable after 13.3 s. The arms can follow
the map by about 15 s when Play is pressed before anything else has arrived.

The light, water and post pass did not change this. On the same link in a headed
browser on 27 December 2026, timed from opening the page with Play pressed at
once until the loading screen has faded out, Prismline took 15.1 to 15.7 s (15.1 s
at `62494bb`) and Cascade, about 14 MB of map files, 82 s (82 s at `62494bb`).

## Scaling

- **Auto starts on Balanced**, or Low on software GL, phone GPUs and old Intel
  HD/UHD graphics. A GPU name alone does not justify enabling High at an
  unknown display resolution. If adaptive resolution needs two downward steps,
  Auto also lowers the effects preset, including Balanced to Low. Selecting a
  preset or changing its advanced options resets this fallback. Explicit
  graphics overrides are retained; High and Ultra remain manual choices.
  Automatic downgrades preserve the reduced resolution instead of immediately
  retrying full resolution on a struggling GPU.
- **Adaptive resolution** is on by default for every preset. It drops the render
  scale in 15% steps whenever a one second window averages under 55 fps, down
  to half. It climbs back after three windows near the best rate seen so far
  (about the display refresh rate, since rAF is vsynced) or over 90 fps, so a
  60 Hz screen recovers too. A climb that drops again within five windows
  doubles the wait before the next one, up to 64 windows.
- **Knife models unload** when nothing holds them (`src/cosmetics/knifeAssets.ts`).
  Each knife's WebP textures take 48 to 64 MB once drawn, so only the knife in
  hand and the last one put away stay loaded.
- **Shaders compile behind the loading screen** (`RenderPipeline.warmUp`). It
  covers the world, shot effects and bullet holes, other players, the equipped
  viewmodel body and weapons and the viewmodel under its in-game lighting, then
  draws one full frame for AO, bloom and the texture uploads. It compiles copies
  of the materials that the pipeline owns, so disposing a temporary character
  does not discard its programs. Auto also prepares the Low world, viewmodel and
  composite variants. The copies are released on the next map load. Changing the
  preset in the middle of a map compiles that preset's effect shaders on first
  use.
- **A map switch frees the old map** (`src/world/disposeMap.ts`): its geometry,
  materials, textures and sky, once the new map's shaders are compiled.
- Per preset (`src/render/quality.ts`, table in `docs/RENDERING.md`):
  - anti-aliasing: FXAA on Low and Balanced, 4x MSAA on High (FXAA on Retina),
    8x on Ultra (4x on Retina);
  - AO on High (12 samples) and Ultra (20);
  - bloom off, then 4 mips, then 6;
  - one sun shadow cascade: off, 1024, 2048, 4096;
  - particle density 0.4, 0.75 and 1;
  - bullet holes alive: 24, 48, 96 and 128;
  - generated normal maps: none, 512, 1024, 2048;
  - anisotropic filtering 2x, 4x, 8x, 16x;
  - pixel ratio cap 1, 1.25 and 2;
  - water: two scrolling wave layers and sky reflections on Low, depth colour and
    foam from Balanced, a third layer of fine waves from High;
  - the moving viewmodel probe of maps without a light grid is off on Low.

## Measured

### RTX 5080, 1920x1080, headed Chromium, D3D11, adaptive off

27 December 2026, `tools/qa/gpu-bench.mjs` on the built `dist`, WebGL2 through
`ANGLE (NVIDIA GeForce RTX 5080, Direct3D11)`. Every value is the median of three
runs. An idle local language model kept about 12 GB of the card's memory. The
Ochre Cut scene fires the AWP at four bots; the Cascade flight surfs through the
air at speed. No run logged a console or page error.

With vsync on a 60 Hz display (5 s windows), as a player sees it:

| scene | fps | p50 | p95 | p99 | GPU p50 / p95 |
|---|---|---|---|---|---|
| Menu, Warden | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.04 / 0.06 ms |
| Menu, Drifter | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.04 / 0.06 ms |
| Ochre Cut combat, High | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.91 / 4.83 ms |
| Cascade spawn, High | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.88 / 4.84 ms |
| Cascade flight, High | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.83 / 4.94 ms |
| Ochre Cut combat, Balanced | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.45 / 4.43 ms |
| Cascade spawn, Balanced | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.43 / 4.19 ms |
| Cascade flight, Balanced | 60.0 | 16.6 ms | 17.1 ms | 17.1 ms | 0.45 / 4.33 ms |

Of the 24 runs one had one frame over 17.7 ms (Cascade flight, High, 59.8 fps).
The higher GPU times here than without vsync are probably the card clocking down
between frames: in one run of each High scene the median was about 4 ms too.

Without vsync (8 s windows), which shows the headroom; most of these frames are
never presented:

| scene | fps | p50 / p95 / p99 | GPU p50 / p95 | draw calls, median / max | triangles, median / max |
|---|---|---|---|---|---|
| Ochre Cut combat, High | 833 | 1.2 / 1.6 / 1.8 ms | 0.93 / 1.49 ms | 155 / 170 | 649k / 684k |
| before | 862 | 1.1 / 1.5 / 1.8 ms | 0.89 / 1.52 ms | 153 / 709 | 650k / 3.62M |
| Cascade spawn, High | 662 | 1.5 / 1.8 / 2.0 ms | 1.07 / 1.51 ms | 167 / 167 | 803k / 803k |
| before | 675 | 1.4 / 1.8 / 2.1 ms | 1.04 / 1.54 ms | 167 / 297 | 803k / 1.52M |
| Cascade flight, High | 725 | 1.3 / 1.7 / 2.0 ms | 1.05 / 1.47 ms | 159 / 160 | 746k / 746k |
| before | 666 | 1.4 / 2.0 / 2.3 ms | 1.06 / 1.96 ms | 160 / 738 | 746k / 4.46M |
| Ochre Cut combat, Balanced | 869 | 1.1 / 1.5 / 1.8 ms | 0.66 / 1.06 ms | 147 / 166 | 635k / 654k |
| before | 882 | 1.1 / 1.5 / 1.8 ms | 0.62 / 1.11 ms | 146 / 702 | 635k / 3.61M |
| Cascade spawn, Balanced | 671 | 1.4 / 1.8 / 2.1 ms | 0.75 / 1.18 ms | 160 / 160 | 771k / 771k |
| before | 692 | 1.4 / 1.8 / 2.0 ms | 0.74 / 1.19 ms | 159 / 288 | 771k / 1.47M |
| Cascade flight, Balanced | 733 | 1.3 / 1.7 / 2.0 ms | 0.77 / 1.22 ms | 152 / 153 | 746k / 746k |
| before | 695 | 1.4 / 1.9 / 2.2 ms | 0.80 / 1.78 ms | 152 / 724 | 746k / 4.46M |

"Before" is `62494bb`. The pass costs up to 4% of the frame rate where the camera
stands still; flight is 5 to 9% faster, most likely because the per-frame probe
is gone. The menu draws 9 calls and 27k (Warden) or 23k (Drifter) triangles. It is
capped at about 118 fps, and with vsync off Chromium waits for its own 60 Hz tick
after each skipped frame, so it reads 54 fps there; that figure says nothing
about its cost.

These are numbers of a fast desktop card. They do not show that a laptop holds
60 fps.

### M5 GPU, 2560x1440, headed Chromium, vsync off, adaptive off

These are back to back runs on the same machine at about load 8, with the
Deagle held. They use `tools/shots/perf.mjs` with an 8 s window. v2 is `main`
before this branch.

| map | v2 | Low | Balanced | High |
|---|---|---|---|---|
| Ochre Cut | 417 / 285 | 435 / 258 | 333 / 165 | 149 / 73 |
| Emberdrift | 417 / 266 | 455 / 261 | 323 / 144 | 149 / 68 |
| Prismline | 526 / 164 | 500 / 241 | 303 / 120 | 164 / 70 |

Values are median fps / 1% low fps (the mean of the slowest 1% of frames).
The Ochre Cut and Emberdrift rows were measured before those maps were rebuilt
with photo textures, architecture and distant scenery (26 December 2026). The
rebuilt maps have not been measured on the M5 yet.
Balanced was the default. A second run while other agents were rendering on
the same machine came in 10 to 50% lower across the board (v2 included), so
treat these as best case on an idle M5.

### M5 GPU, 2880x1800 (Retina, 1440x900 window), headless Chromium, adaptive off

Ochre Cut with the knife, `?perf=4`, rAF on a 120 Hz cadence, so a frame that
misses 8.3 ms waits for the next one (60 fps is the next step down).

| preset | median fps | median frame |
|---|---|---|
| Balanced (1.25 pixel ratio, FXAA) | 120 | 8.3 ms |
| High with 4x MSAA | 60 | 16.7 ms |
| High with FXAA (the former Auto choice on this Mac) | 95 to 115 | 8.7 to 10.5 ms |
| Ultra with 8x MSAA | 38 | 26 ms |
| Ultra with 4x MSAA (its Retina default) | 60 | 16.8 ms |

MSAA costs about the same at 2x and 4x here (61 against 60 fps): the resolve of
two multisampled half float passes at 2880x1800, not the sample count, is the
cost. AO costs about 1 fps. That's why High uses FXAA on dense screens.

### Map switches and the first frames, RTX 5080, 1600x900, headless Chromium, High, adaptive off

Geometries and textures three keeps on the GPU while one page goes round
Prismline, Cascade and Ochre Cut four times (`tools/qa/map-switch-memory.mjs`):

| | first lap, Ochre Cut | fourth lap, Ochre Cut |
|---|---|---|
| before | 185 / 88 | 686 / 253 |
| now | 57 / 54 | 57 / 54 |

Before, each lap left 167 geometries and 55 textures behind. From the second lap to
the fourth the JS heap grew by about 5.5 MB then and by 0.3 to 0.5 MB now.

The first frame of play used to block for 0.8 to 1.1 s while the loading screen
faded out: 11 or 12 shaders were compiled in it. Each Deagle or AWP shot compiled 3
to 6 more, and the first one took a 22 to 53 ms frame. Now nothing compiles once the
fade starts, which takes its normal 0.37 s, and the first shot's worst frame is 17 to
22 ms at 60 Hz. The time until the loading screen is gone hasn't changed: about 3 to
3.5 s in both, four runs per map.

### Worst-case proxy: software GL, 4x CPU throttle, 1280x720

This is headless Chromium on SwiftShader with
`Emulation.setCPUThrottlingRate(4)`, run through `tools/shots/fps.mjs` with a
3 s warm up and an 8 s window.

| build | Ochre Cut | Prismline |
|---|---|---|
| v2, adaptive off | 7.0 / 4.6 | 7.4 / 4.8 |
| v2, adaptive on | 19.8 / 4.8 (settles at 640x360) | |
| Low, adaptive off | 6.3 / 5.0 | 8.7 / 3.9 |
| Balanced, adaptive off | 2.8 / 1.8 | 2.7 / 2.0 |
| High, adaptive off | 1.6 / 1.1 | |
| **Auto (picks Low), adaptive on** | **20.0 / 4.9 (settles at 640x360)** | |

On the worst hardware the default experience costs the same as v2. Balanced
and High are three to five times heavier than Low there, which is why Auto
never picks them on software GL.

### Movement tick, `npm run bench:physics`

Recorded runs replayed through `MovementController.tick` and `CollisionWorld` in
Node on a Windows desktop. "Before" is `main` at 21b66d9.

| map | µs/tick before | now | KB allocated/tick before | now |
|---|---|---|---|---|
| Prismline | 101.3 | 12.8 | 119.7 | 10.1 |
| Lumen | 118.0 | 10.3 | 126.2 | 9.0 |
| Cascade | 103.6 | 10.2 | 121.1 | 9.9 |
| Vanta | 92.6 | 9.4 | 117.6 | 9.6 |
| Ochre Cut | 206.1 | 4.5 | 154.5 | 5.3 |
| Emberdrift | 126.9 | 4.5 | 124.7 | 5.5 |

Almost all of the gain is in `CollisionWorld`: a capsule trace asks the BVH once for
the triangles along the whole sweep instead of once per step.

### Main thread per frame, RTX 5080, 4x CPU throttle, 1600x900, Balanced

Headless Chrome on D3D11 at 60 Hz, adaptive off, 8 s of running and hopping per
sample. Median of four samples per build, builds alternated.

| map | mean before | now | p99 before | now |
|---|---|---|---|---|
| Prismline | 6.0 ms | 5.7 ms | 13.8 ms | 10.0 ms |
| Ochre Cut | 7.6 ms | 5.0 ms | 14.2 ms | 8.7 ms |
| Emberdrift | 7.9 ms | 5.2 ms | 15.4 ms | 10.7 ms |

Single samples of the same build differ by up to 2x, so compare medians only. The
Prismline mean is within that noise. Most of what is left is three.js drawing.

### What isn't measured

I had no Intel or AMD laptop to test on, so the Balanced 60 fps target on a
typical laptop is an estimate. Balanced takes about 3 ms per frame on the M5 at
1440p. At 1080p and a 1.25 pixel ratio cap on a GPU four to five times slower
(Iris Xe class), that works out to roughly 8 to 12 ms. Adaptive resolution
covers the rest. Run `tools/shots/fps.mjs` on a real laptop to confirm.

## Rerun

```bash
export PLAYWRIGHT_MODULE=<playwright index.mjs> CHROME=<chrome for testing>
# frame times, GPU time, draw calls and triangles, needs a build with the hooks and combat
VITE_DEV_TOOLS=true VITE_ENABLE_COMBAT=true npm run build
node tools/qa/gpu-bench.mjs http://127.0.0.1:<port> --runs 3 --out bench.json
node tools/qa/gpu-bench.mjs http://127.0.0.1:<port> --runs 3 --seconds 5 --vsync --out vsync.json
# M5, per preset (dev server on the lan ip, chromium can't reach 127.0.0.1 here)
node tools/shots/perf.mjs http://<lan-ip>:<port> out.json "shot=aim_ochrecut&weapon=deagle&perf=8&adaptive=0&quality=medium=ochre_balanced"
# worst-case proxy
SOFTWARE=1 CPU_THROTTLE=4 WIDTH=1280 HEIGHT=720 SECONDS=8 node tools/shots/fps.mjs http://<lan-ip>:<port> out.json "shot=aim_ochrecut&weapon=deagle&adaptive=0&quality=low=ochre_low"
# what stays in memory across map switches, exits 1 when it grows (needs a VITE_DEV_TOOLS=true build)
node tools/qa/map-switch-memory.mjs http://<lan-ip>:<port> out.json 4
```

The M5 and software GL results are in `tools/perf/results-polish-*.json`.

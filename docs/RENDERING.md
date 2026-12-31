# Rendering

How a WebStrafe frame is drawn after the v2 polish pass, what each quality
preset turns on, and which three.js techniques it borrows.

## Frame

`src/render/RenderPipeline.ts` owns the frame:

1. The world renders into a half float (HDR) target, with 4x MSAA on High.
2. On High and Ultra, SSAO (`Ssao.ts`) runs on the world depth: Alchemy style AO
   over a Vogel spiral and a blur across at half resolution, then a blur down
   at full resolution. That last pass weighs by the depth of the pixel it
   fills, so an edge keeps its own AO instead of a halo from what is behind it.
3. The viewmodel renders into the same target after a depth clear, with its own
   camera and field of view.
4. Bloom (`Bloom.ts`) builds a mip chain from half resolution. It uses the
   13-tap downsample with a soft threshold and a Karis average on the first
   level, then tent upsamples added back up the chain. The renewed maps set the
   threshold above sunlit stone, so only the sun, flashes, tracers and glints
   glow. On maps with `grade.shafts` a 24 step radial march at quarter
   resolution adds light shafts while the sun is on screen. Only light near the
   sun feeds it, so a muzzle flash never grows rays.
5. One composite pass does everything else: AO on world pixels only, bloom,
   FXAA (Low and Balanced), exposure, white balance, contrast and saturation,
   then the tone map, the look LUT, vignette and dither. AO fades out on pixels
   in full sun, it belongs to sky light. The result goes straight to the
   canvas. FXAA blends light squeezed into 0..1, so the grade runs once per pixel.

The canvas itself has no MSAA and no three.js tone mapping. The grade lives in
`grade.ts` with an exact inverse, so the sky and fog colours authored in each
map's `meta.json` show on screen as authored. The tone map is AgX in Benjamin
Wrensch's compact form with a small look on top (slope, lift, power,
saturation) that puts back contrast without losing the blue in warm shade.

After it comes a 32³ half float LUT (`createLookLut`), mixed in by `look` in a
map's `grade` (Ochre Cut and Cascade use it, others stay at 0): slate blue in the
shadows, warm highlights, less chroma in neon colours. Black, mid grey and
white stay put. `filmLook` is the source of the LUT and part of the inverse.

The covered world is not rendered while the menu is open. The separate lobby
character preview keeps full resolution, draws at most every 8.5 ms (60 fps on a
60 or 120 Hz display, 72 on 144 Hz) and skips hidden-document draws. Its ground and foot shadows are presentation geometry,
not additional real-time shadow-map passes.

### AO regression (2026-10-09)

Half-resolution AO must reconstruct positions at the centers of the actual
full-resolution depth texels. Using the unsnapped UV with nearest-filtered
depth produces false normals and horizontal/vertical dark bands on flat
surfaces. Out-of-image and empty-sky taps are rejected; image borders use valid
one-sided derivatives. AO remains enabled on High and Ultra.

`tools/qa/ssao-check.mjs <local-dev-url> [output-directory]` tests the real GPU
passes: empty floors and walls must remain unoccluded, while a box against the
floor must retain contact shading. Supply `PLAYWRIGHT_MODULE` and `CHROME` when
using a local browser install. On this Mac, `LOCAL_IP` can map the localhost
hostname to the LAN interface while preserving localhost's origin policy.

## Presets

`src/render/quality.ts`. Auto starts on Balanced (the `medium` id), with known
software renderers, phone GPUs and old Intel HD/UHD graphics starting on Low.
At adaptive scale 0.71 or lower, Auto can step down to Low; explicit quality
changes reset that fallback. High and Ultra are opt-in. Lower-quality shader
variants are warmed behind loading to reduce the fallback hitch.
Adaptive resolution (`src/app/AdaptiveResolution.ts`) stays on
for every preset and steps the render scale down whenever a one second window
drops below 55 fps.

| | Low | Balanced | High | Ultra |
|---|---|---|---|---|
| anti-aliasing | FXAA | FXAA | 4x MSAA (FXAA on Retina) | 8x MSAA (4x on Retina) |
| bloom | off | 4 mips | 6 mips | 6 mips |
| SSAO | off | off | 12 taps | 20 taps |
| water | waves, sky, sun glint | + depth colour, foam | + fine waves | + fine waves |
| sun shadows (players, one cascade) | off | 1024 | 2048 | 4096 |
| world materials | Lambert over the lightmap | standard, generated normal maps and gloss | same as Balanced | same as Balanced |
| generated normal maps | none | 512 | 1024 | 2048 |
| texture filtering (anisotropic) | 2x | 4x | 8x | 16x |
| viewmodel light, maps without `probes.bin` | sky capture | world probe | world probe | world probe |
| pixel ratio cap | 1 | 1.25 | 2 | 2 |
| particle density | 0.4 | 0.75 | 1 | 1 |
| bullet holes alive | 24 | 48 | 96 | 128 |

Settings > Video > Advanced lets the player override anti-aliasing (off, FXAA,
2x, 4x or 8x MSAA), shadows, AO, bloom and texture filtering on top of any
preset (`applyOverrides`). The resolution scale goes from 50% to 200%; over
100% supersamples, capped at 3 drawing buffer pixels per CSS pixel.

"Retina" means 1.75 or more drawing buffer pixels per CSS pixel before the
adaptive scale (`GameApp.pipelinePreset`). There the MSAA resolve costs the
most and the small pixels hide the edges, so High's preset anti-aliasing turns
into FXAA and Ultra's into 4x. An anti-aliasing mode picked under Advanced is
always used as is.

Balanced drops MSAA on purpose. three.js resolves a multisampled target after
every `render()` call and the frame renders the world and the viewmodel in two
calls, so MSAA costs two full resolves per frame. On the M5 at 1440p that was
the single biggest cost (about 3 ms for 4x).

## Lighting

- **Split lightmaps.** Cycles bakes the full diffuse light, the sun alone and the
  sun's visibility. The shipped lightmap holds indirect light in RGB and sun
  visibility in alpha (`tools/blender/maps/maplib.py`, `docs/assets/maps.md`).
  At runtime the sun is a real light scaled by the baked visibility. That gives
  sharp baked shadows plus live specular, normal maps and shadows from players.
  Trims under 1.5 m² would waste the atlas on tiny islands, so their light is
  baked per vertex into `COLOR_0` with the same split.
- **Wear, land and probes** (Cascade and Ochre Cut). `weather.webp` shares the
  lightmap's UVs and stains the stone with grime, damp, sun bleach and tone per
  block. The surveyed land is a fully baked unlit texture plus tiled rock and
  grass detail near the camera (`terrainMaterial.ts`): brightness from the grey
  `terrain.ktx2`, colour from the small `terrain_hue.webp`, because ETC1S tints
  shaded rock. `probes.bin` is an SH9
  probe grid with sun visibility over the play space, `sh9Probes.ts` samples it
  trilinearly.
- **Light on moving things** (`probeLight.ts`, `bounceLight.ts`). `ProbeLight`
  samples the grid where something is and eases towards it with a 90 ms time
  constant, so a surfer crossing a shadow at 1,800 u/s never sees a pop. A step
  over 6 m in one frame is a respawn and takes the new light at once.
  - Operators sample at their body. `patchBounce` replaces their image based
    diffuse with the baked light, dims reflections by the same share and masks
    the sun with the baked visibility. The menu has no grid and stays as it was.
  - The gun and arms sample at the eye. Their scene is lit by a capture of the
    world, so `bounceOverCapture` gives a light probe the difference between baked
    and captured light. Capture plus probe is exactly the baked light.
- **Sky.** The renewed maps use a CC0 panorama (`skyMaterial.ts`), the others a
  linear HDR dome (gradient, sun disc, self-shadowed clouds). Either one is
  captured to a PMREM for image based light on players and weapons.
- **Haze.** `aerialHaze.ts` replaces the flat fog on maps with
  `environment.haze`: far stone takes the horizon's colour, warmer towards the
  sun, and mist can pool in low ground.
- **Water.** `waterMaterials.ts` draws lakes, rivers and falls in one pass
  without another scene render. Lakes and the sea:
  - normals from two or three layers of one ripple tile (`rippleTexture.ts`)
    that scroll in different directions. Its mips average the slopes, and what
    far waves lose comes back as roughness, so the horizon doesn't sparkle;
  - Fresnel reflection (F0 0.02) of the panorama and a GGX sun glint;
  - colour by depth: red fades first, sand turns turquoise, then blue. The
    depth comes from `shoreMap.ts`, one top down view of the land rendered when
    the map loads. Lines of foam run up where it is under about 2 m.

  Rivers and falls flow along their UVs, white at the banks, in rapids and
  where they drop into the lake. Still stretches reflect the sky.
- **Viewmodel reflections.** `src/render/ViewmodelProbe.ts` renders a 32 px cube of
  the world at the eye and prefilters it. With a light grid it does that once
  per map (`captureOnce`), the grid takes care of where the player is. On maps
  without one it follows the player, one face per frame. The sun hits gun and
  arms from its real direction, dimmed by a ray from the eye when the player
  stands in shadow. Tracers, flashes and particles live on `EFFECTS_LAYER` so
  the probe never captures them.
- **Shading frames.** Some glbs carry zero length normals or tangents, which
  become NaN pixels that bloom spreads into black blocks. `shadingFrames.ts`
  repairs them when a model loads.

## Effects

`src/combat/CombatEffects.ts` and `src/combat/effects/`:

- Tracers are one camera-facing capsule each (4 vertices), shaded per pixel by
  distance to the segment. The core is HDR, so bloom gives the glow without
  stacked additive quads. Tracers fly at 950 m/s (Deagle) and 1500 m/s (AWP),
  with at least 14 ms on screen, so even a wall at point blank shows a streak.
  Both leave their whole path glowing for about 50 ms, so a hit stays tied to
  the gun; the AWP round also leaves half a second of faint hot air.
- Muzzle flashes (`MuzzleFlash.ts`) are one mesh per shot in the viewmodel layer
  that follows the muzzle socket: flame sheets out of the crown and the brake's
  vents, gas balls and a white core, turned to the camera in the vertex shader.
  They blend premultiplied, so they stay amber in front of a sunlit wall. A few
  smoke puffs follow. A point light lights the viewmodel, and `MuzzleLight.ts`
  is a second warm light in the world for the walls and floor near a shot.
- Spent cases come from `ShellCasings.ts`: instanced meshes, thrown from the
  ejection port on the clip's `eject` event (when the AWP bolt is back, right
  after a Deagle shot). Each arc is traced against the map when it starts. They
  live in the world scene, spawned nearer by the ratio of the two lenses, so a
  case looks as big as the gun it leaves.
- Impacts are GPU instanced particle bursts per surface kind (sparks, dust,
  chips, blood, smoke). Gravity, drag and stretch run in the vertex shader, so
  each burst only needs its age uniform set per frame. A far hit is thrown wider,
  or it would be a few pixels.
- Tracers, flashes and bursts go back to a pool (`EffectPool.ts`) when they
  expire, so sustained fire reuses their meshes and materials.
  `stageForCompile()` puts one of each in the scene for the shader prewarm.
- Decals are multiply blended quads with a texture per surface, so they take
  the exact light of the wall under them.
- `src/world/SurfaceProbe.ts` finds the surface kind, point and normal at a hit
  with a three-mesh-bvh raycast. Trim stands proud of the collision hull, so
  the mark and the dust move onto the drawn surface. Damage never reads it.

## Speed feel

`src/app/SpeedFeel.ts` and `src/render/AirStreaks.ts` only change the picture:
aim, the shot origin and movement never read them. Below 15 m/s nothing
happens. From there to 44 m/s, and only in the air in first person, the field
of view widens by up to 13% and faint wind streaks appear at the screen edges.
A hard landing dips the camera by at most 7.5 cm. "Speed effects" in the HUD
settings turns all of it off.

## three.js techniques used

Studied from the threejs.org examples and docs, then written for this pipeline:

| technique | example it follows | where |
|---|---|---|
| HDR render target, custom composite, dithering | `webgl_postprocessing` family | `RenderPipeline.ts` |
| mip chain bloom | `webgl_postprocessing_unreal_bloom` (the idea; the filter is the 13-tap/tent version) | `Bloom.ts` |
| screen space AO | `webgl_postprocessing_sao`, `webgl_postprocessing_gtao` | `Ssao.ts` |
| AgX tone mapping | `webgl_tonemapping` (AgX) | `grade.ts` |
| PMREM image based lighting | `webgl_materials_envmaps_hdr`, `webgl_pmrem_test` | `MapEnvironment.ts` |
| dynamic cube capture for local reflections | `webgl_materials_cubemap_dynamic` | `ViewmodelProbe.ts` |
| lightmaps with a second UV set | `webgl_materials_lightmap` idea, extended with `onBeforeCompile` | `worldMaterials.ts` |
| instanced particles | `webgl_instancing_*`, `webgl_buffergeometry_instancing` | `ParticleBurst.ts` |
| decals | `webgl_decals` (the idea; quads instead of `DecalGeometry` so a hit costs nothing) | `ImpactDecals.ts` |
| BVH raycasts | three-mesh-bvh examples | `SurfaceProbe.ts` |

Considered and skipped: TAA (it smears thin tracers and adds latency; MSAA
covers geometry edges), SMAA on High (MSAA looks better on the viewmodel), and
real-time shadow maps for the whole world (the baked visibility is sharper and
free).

Budgets, scaling rules and measured fps are in `docs/PERFORMANCE.md`.

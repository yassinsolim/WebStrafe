# WebStrafe

WebStrafe is a browser-based Three.js surf sandbox inspired by classic CS:GO/CS2 bhop + surf servers.  
The focus is movement feel: bunnyhop timing, air-strafe speed gain, and surf ramp flow.

## Features

- Source-style kinematic movement controller
- Fixed-timestep simulation at `128 Hz`
- Surf/ground/air mode handling with ramp clipping + slide move
- Map manifest system with BVH collision against static triangle meshes
- First-person viewmodel pipeline (separate render scene/camera)
- Knife/glove loadout presets with animation ranges
- Run timer + finish detection to lowest platform
- Online leaderboard submission by player name
- Multiplayer presence with original procedural T/CT player models
- Debug HUD for movement, slope, collision and surf state

## Run Locally

### Prerequisites

- Node.js 20+
- npm

### Dev

```bash
npm install
npm run dev
```

`npm run dev` starts both:
- Vite client (`http://localhost:5173`)
- Multiplayer/leaderboard server (`http://localhost:8787`)

For the one-bot combat range, use `npm run dev:combat`. This managed process
starts the bot backend first, then Vite on `http://127.0.0.1:5174`, verifies
the HTTP and WebSocket proxies, monitors both children, and stops both together.
With it running, `npm run verify:combat-runtime` performs a 90-second proxy
health check.

### Native combat browser verification

Run the complete player-facing firearm check with:

```bash
npm run verify:combat-browser
```

The command owns and cleans up a fixed loopback bot backend (`8787`), Vite
(`5174`), and Chrome CDP session (`9223`). It uses a fresh browser profile,
1600×900 DPR 1, and only native CDP mouse press/release, held key, wheel, Escape,
and menu-click input. It does not call game objects or inject gameplay/network
events. Read-only CDP observations cover real WebSocket outcomes, DOM/a11y state,
screenshots, application console output, and `WebAudio` graph events plus
`WebAudio.getRealtimeData` after the Play gesture. The verifier installs no page
preload script, binding, constructor replacement, or prototype patch.

Success writes `results.json` plus representative PNGs under the system
temporary directory and prints that path in one machine-readable `RESULT` line.
Failures are bounded, exit nonzero, retain the same concise evidence, and stop
owned children. Set `CHROME_PATH` when Chrome/Chromium is not in a standard
location; `COMBAT_BROWSER_TIMEOUT_MS`, `COMBAT_BROWSER_HEADED=1`, and
`COMBAT_BROWSER_OUTPUT=.artifacts/combat-browser` are optional.

### Netcode bench

`npm run bench:net` runs bot clients against the real server through a
latency/jitter/loss proxy and reports visual error, stutter, bandwidth and hit
rate. See `docs/revamp-plan.md` for the measured before/after numbers.

### Physics bench

`npm run bench:physics` replays recorded runs on six maps and prints the time and
allocation per movement tick, plus a hash of every resulting state. A pure
speed-up must keep the hash. See `docs/PERFORMANCE.md` for the numbers.

### Test + Build

```bash
npm run test
npm run build
```

## Controls

- `W/A/S/D`: move
- `Mouse`: look
- `Space`: jump
- `R`: reset to spawn
- Run timer resets on `R`
- `Y`: inspect
- `LMB` / `RMB`: knife attacks
- Menu → **Knives**: pick any of the 20 knife types (procedural, original models)
- `Esc`: unlock pointer / return to menu

## Project Structure

- `src/app/` - runtime orchestration and main game loop
- `src/movement/` - movement math + controller + movement tests
- `src/world/` - map loading, spawn resolution, BVH collision
- `src/ui/` - menu + HUD
- `src/cosmetics/` - viewmodel rendering + cosmetic animation/material systems
- `src/network/` - leaderboard API + multiplayer socket client
- `src/multiplayer/` - remote player model rendering
- `server/` - secure leaderboard + websocket multiplayer backend
- `tools/` - offline conversion/generation scripts

## Map & Asset Notes

- Map/knife metadata lives in:
  - `public/maps/manifest.json`
  - `public/cosmetics/manifest.json`
- Conversion pipeline docs:
  - `tools/README.md`

## Attribution

- All 20 selectable knives are original procedural models generated in code (`src/cosmetics/ProceduralKnife.ts`); no external assets

- All maps (Prismline, Lumen, Cascade, Vanta, Emberdrift, Ochre Cut and the Movement Test Scene) are original, built by scripts in `tools/blender/maps/` and `tools/generate-sample-assets.ts`. Cascade, Emberdrift and Ochre Cut use CC0 stone and sky photography from Poly Haven (listed in `CREDITS.md`), the rest have procedural textures; see `docs/assets/maps.md`
- The two operators, Warden (CT) and Drifter (T), are built from the MIT licensed Microsoft Rocketbox avatars by `tools/characters/build-skins.sh`
- The first-person cyborg arms, their plate kits, the wristwatch, Deagle and AWP are original models built by scripts in `tools/blender/arms/` and `tools/blender/weapons/`; every viewmodel animation is authored in code (`src/viewmodel/`). See `docs/assets/arms.md` and `docs/assets/weapons.md`
- Gunshots, reloads, bolt and slide, knives, footsteps, landings, wind and hit confirms are CC0 Freesound recordings, documented in `public/audio/README.md`. The katana, UI sounds and the fallbacks are original procedural Web Audio synthesized at runtime. Valve/CS2 proprietary audio is not bundled.
- The full attribution list lives in `CREDITS.md` and the in-game Credits tab.

## Deployment

Every push to `main` is built and published automatically to the self-hosted web server.
Response headers, rewrites and URL rules live in `site.json`. Supabase setup and the optional
game server are covered in `docs/DEPLOY.md`.

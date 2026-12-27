# Audio

## Firearm recordings

The firearm shot and reload samples are Creative Commons 0 recordings from
Freesound:

- `deagle_shot.mp3`: high-quality preview of "Magnum Research Desert Eagle"
  by areniporgen, recorded close outdoors from a real .50 Action Express
  Desert Eagle, Freesound sound 712310.
  <https://freesound.org/people/areniporgen/sounds/712310/>
- `awp_shot.mp3`: high-quality preview of "Sniper Shot in Field 3 (M2010
  Enhanced Sniper Rifle ESR)" by qubodup, extracted from a real M2010 live-fire
  recording, Freesound sound 855608.
  <https://freesound.org/people/qubodup/sounds/855608/>

- `deagle_reload.mp3`: high-quality preview of "PistolReloadSound.wav" by
  MaximBomba, Freesound sound 432139.
  <https://freesound.org/people/MaximBomba/sounds/432139/>
- `awp_reload.mp3`: high-quality preview of "Rifle-or-shotgun-reload.wav" by
  MaximBomba, Freesound sound 432141.
  <https://freesound.org/people/MaximBomba/sounds/432141/>

All source pages designate the recordings under CC0 1.0:
<https://creativecommons.org/publicdomain/zero/1.0/>

The local files retain the Freesound preview encoding. They are decoded once
into the shared Web Audio engine (`src/audio/AudioEngine.ts`). Local shots play
in 2D, remote shots through a positional panner. The reload recordings only
supply the magazine cues, scheduled on the audio clock to match the reload
clips. Every shot also gets a low thump, and the AWP a valley tail, from `foley/`.

## Foley recordings

The 25 mono MP3 clips in `foley/` are cut from fifteen CC0 Freesound recordings:
AWP bolt, Deagle slide, dry fire, draw, scope, brass, four stone steps, jump and
landing, hit confirms, the shot layers and the wind loop. Source URLs, authors,
hashes and the exact edits are in [`foley/sources.json`](foley/sources.json);
attribution also appears in [`CREDITS.md`](../../CREDITS.md#audio).

Some are stand-ins rather than the thing itself: the thump is a dynamite blast,
the AWP bolt is a Mosin Nagant, the Deagle slide a Sig P229, the scope click a
flashlight switch, the hit tick a wood block and the kill confirm a desk bell.

Rebuild with Node and FFmpeg installed. The build checks each source page for
CC0 before it uses the recording:

```sh
node tools/audio/build-foley.mjs
```

`src/audio/Foley.ts` sets the levels and the random pitch and gain, and never
plays the same take twice in a row. `src/audio/WindRush.ts` loops the wind while
the player moves faster than 500 u/s: level and high-pass cutoff rise up to and
past 2000 u/s, and it is quieter on the ground.

## Knife recordings

The 32 mono MP3 clips in `knife/` are edited from eleven CC0 Freesound
recordings. They replace synthesized knife sounds when decoded. Exact source
URLs, authors, input/output hashes and measured peaks are in
[`knife/sources.json`](knife/sources.json); attribution also appears in
[`CREDITS.md`](../../CREDITS.md#audio) and the in-game credits.

The recordings cover knife swishes, a training butterfly knife, pocket-knife
and assisted-opening snaps, cloth, steel scrapes, foam prop impacts,
blade-to-anvil contacts and a melon-foley withdrawal. Catch and closing cues
reuse quieter edited prop contacts; they are not recordings of those exact
in-game actions. No Valve recordings or audio extracted from CS2 footage ship.

Rebuild with Node and FFmpeg installed:

```sh
node tools/assets/build-knife-audio.mjs [source-cache-directory]
```

The default cache is `webstrafe-knife-foley` under the system temporary
directory. The build downloads public high-quality previews, checks the source
pages for CC0, trims and filters the selected sections, aligns their peaks,
level-matches them and validates each encoded result. The original downloads
and licence-page receipts remain in the cache, outside the shipped asset set.

`KnifeAudio` preloads the clips on Play. Three recorded takes alternate for
swings, opening snaps, butterfly contacts and impacts. Draws use different
fixed-blade, ring and pocket handling; the Stiletto has its own opening snap.
Inspects include quiet cloth cues and distinguish closing from opening.

The recording's peak is scheduled to the attack phase in `knifeClips.ts`, not
the input edge: straight-blade stabs contact at 0.13 s, ring-knife stabs at
0.30 s, and backstabs have their own timings. Wall sounds use the same contact
time. Early local hit confirmations wait only until that visual contact;
late confirmations play immediately. Damage and server timing are unchanged.

Switches and interrupted inspects stop hand sounds, including queued voices.
Confirmed world impacts keep their tails. Remote swings and impacts remain
positional. The procedural recipes are fallbacks while a recording is loading
or if decoding fails; they are not layered over a successfully played clip.

## Procedural sounds

`src/audio/ProceduralSfx.ts` synthesizes the katana sounds, UI sounds and the
respawn cue. Its other recipes are fallbacks that play only while a recording is
loading or if it fails to decode. These are original WebStrafe work.

The knife swing `.ogg` files that used to live here had no recorded source or
licence and were removed.

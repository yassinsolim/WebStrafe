# Characters

Players wear a whole-body **skin** (the default) or the older **kit**, which only
shows up on players who pick it in the customize screen.

## Skins

Two human operators put together from the
[Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) avatar
library (MIT, credited in `CREDITS.md` and on the skin cards in the customize
screen), re-posed onto the game skeleton and re-dyed:

| id | parts |
| --- | --- |
| `drifter` (T default) | `Police_Male_02`: body, balaclava head with headset, chest rig, pistol |
| `warden` (CT default) | `Military_Male_04`: body, head, plate carrier; `Police_Male_02`: helmet and goggles |

The sources stay outside the repo:

```sh
sh tools/characters/fetch-rocketbox.sh                    # into $WEBSTRAFE_ASSETS/rocketbox
sh tools/characters/build-skins.sh [warden,drifter]       # RENDERS=<dir> for blender stills
```

Per skin it writes `public/characters/skins/<id>.glb` (3 LODs) and four WebP
atlases: `_color` (albedo), `_normal`, `_data` (R glow, G roughness, B metalness)
and `_mask` (R/G/B paint zones). `skins.test.ts` caps a skin at 2.5 MB; both are
around 1 MB. LOD0 is 14k triangles (Warden) and 9k (Drifter).

### Pipeline

1. `tools/blender/characters/build_skins.py` imports the avatars and maps their
   3ds Max Biped bones onto the game's (`bip_map`; twist, face and toe bones
   follow their nearest mapped parent). It scales the model so the neck sits at
   the game's neck height and puts the soles on the floor.
2. Each skin keeps its own proportions. Its joints keep the source's spine,
   neck, head, clavicle and hip positions; the limbs and fingers take the game
   skeleton's bone directions with the source's bone lengths. The source rig is
   posed into that bind pose (limbs only turn, nothing stretches) and baked.
   The hand turns as a whole frame (knuckle line and palm) onto the game's hand.
3. Each source material gets a cell of one atlas and its UVs move into it.
   `tools/characters/skin_textures.py` fills the cells from the source textures,
   dyes the cloth and gear (`DYES`) and draws the paint masks from UV rectangles
   (`ZONES`). It prints the zones' mean colours and luminances, which go into
   `SKIN_INFO` in `src/characters/catalog.ts`.
4. Emblem and callsign spots are ray cast onto the flattest front-facing points
   of the upper chest.

To add a skin: add it to `SKINS` in `build_skins.py` with its sources and an
atlas cell per material, add its dyes and zones in `skin_textures.py`, then add
it to `SKINS` and `SKIN_INFO` in `catalog.ts` and to `src/credits.ts`.

### Runtime

`skins.ts` loads a skin when someone wears it; one that fails to load is replaced
by the other operator, then by the procedural soldier. `ArmorCharacter` moves the
shared skeleton onto the skin's joints (same bone orientations, so `playerRig.ts`
poses it unchanged) and draws it with `SkinMaterial`: the atlas plus three paint
zones. A zone whose look colour is the skin's own colour shows the art untouched;
any other colour repaints it, scaled by each texel's luminance over the zone's
mean so shading and grime survive. The finish pushes the painted zones' roughness
and metal. First person always draws `arms.glb` in the look's colours.

The look (`look.ts`) has `skin: 'drifter' | 'warden' | 'kit'`, two letters on
the version 2 wire (`df`, `wd`, `kt`). A look on a body that no longer exists
(stored or from an older client) becomes the team's operator in its own paint.
Bots wear their team's operator.

# Armored kit

The older characters: a real human body under five swappable armor sets
(Strafe, Anvil, Vector, Quill, Edge), five slots each (helmet, arms, chest, legs,
class item). Edge has slim gloss plates over chrome under-layers on the
synthetic muscle suit, segmented armour on every
finger bone, a blade visor and an empty scabbard across the back. Its pieces are
in `tools/blender/characters/edge_set.py`; the other sets share `armor_sets.py`. Any mix of pieces merges into one skinned mesh per LOD with one
material, recoloured per player from the look (`src/characters/look.ts`).

## Build

```sh
sh tools/characters/build-armor.sh        # 4096 px atlas, ~5 min idle machine
```

Writes `public/characters/armor.glb`, `armor_normal.webp` and `armor_orm.webp`.
Needs Blender 5.x with the MPFB2 extension installed and enabled (the build runs
without `--factory-startup` so the extension loads). Rebuild `rig.json` with
`npx tsx tools/characters/export-rig.ts` only when `src/characters/skeleton.ts`
changes.

## Pipeline (`tools/blender/characters`)

1. `mpfb_body.py`: an MPFB2 human (MakeHuman CC0 assets) with the game_engine
   rig. The game skeleton uses its torso, neck and leg joints
   (`mpfb_joints.json`) and its 15 finger bones per hand (`mpfb_fingers.json`,
   `FINGER_JOINTS` in `skeleton.ts`); only the arms are posed straight into the
   game's A-pose before the pose is baked into the rest shape. MPFB's weights
   are renamed onto the game bones. Hands stay open at rest: `playerRig.ts`
   curls the fingers into a knife grip (right) and a relaxed hand (left) at
   runtime.
2. `armor_sets.py` with `armorkit.py` (the plate kit from the asset research
   prototype): smoothed shells are wrapped around the body, 2D plate outlines
   are projected onto them, then thickened and bevelled in two or three layers.
   `STYLES` holds each set's shape language.
3. `bake_atlas.py`: every full-resolution piece plus the body is smart-UV
   projected and packed into one atlas. LODs are cut afterwards, so they share
   the UVs, and custom normals are carried over from the full piece. Cycles then
   bakes on LOD0:
   - `armor_normal`: tangent normals, with rounded edges from a bevel shader
     plus CC0 micro detail per material (painted steel, panel seams, brushed
     metal, fabric, leather), box projected from `textures/`.
   - `armor_orm`: R = AO (each set baked against the body and itself only),
     G = roughness detail around 0.5, B = edge wear, A = grime (cavity dirt and
     run-off streaks, 1 = clean).
4. `build-armor.sh` optimizes the GLB (meshopt, 16-bit UVs) and writes WebP
   atlases (ORM at half size).

## Runtime

`library.ts` loads the GLB and the atlas. `ArmorCharacter` merges the picked
pieces, and `ArmorMaterial` colours by per-vertex material slot, samples the
atlas for normals, AO, roughness detail, edge wear and grime, and applies the
finish (Camo breaks the paint into a pattern of the three paint colours).
`ArmorCharacter` also scales a few bones after binding (legs 1.06, upper body
0.96, helmet 0.93, hips lifted to keep the feet down) so the sets read less
stubby, and `applyKnifeIdlePose` aims the armored knife stance in model space:
knife hand low in front, left hand in a loose guard, left foot a short step
ahead. Gun stances are in `src/multiplayer/firearmPose.ts`, menu idles in
`applyMenuIdlePose` (docs/VIEWMODEL_FEEL.md).
The look travels in the `armor` part of the shared cosmetics field
(`src/network/cosmetics.ts`, `lookToArmor` / `armorToLook`).

## Budget

LOD0 is about 36k to 62k triangles per character (body about 9k, Edge the
heaviest for its finger segments), LOD1 is 40% of that and LOD2 is 14%.
`src/characters/__tests__/library.test.ts` caps LOD0 at 65k. Download: GLB
about 5.6 MB plus about 3.5 MB of atlas.

## Credits

MakeHuman CC0 assets, ambientCG and Poly Haven CC0 materials: see `CREDITS.md`.

## First person

There is no separate first-person armor asset. `FirstPersonArmor` (`fpArmor.ts`)
takes the chosen kit's own forearm, elbow and hand plates from the library and
`fpTransplant.ts` moves them onto the first-person arms rig: each vertex is
carried from the body's upper arm, forearm and hand frames into the rig's
matching frames, the forearm radius is rescaled slice by slice to the sleeve,
and every vertex takes the skin weights of the nearest glove or sleeve vertex
(small pieces ride rigidly on their averaged weights) and is pushed out of it.
The plates share the atlas, finish and colours other players see. The bare
forearm is tinted to the dark undersuit while armor is worn.

/**
 * Single attribution registry. The in-game Credits tab renders it and
 * CREDITS.md is generated from it (`npx tsx tools/generate-credits.ts`).
 * A test fails when CREDITS.md drifts or a credited file disappears.
 */

export type CreditCategory =
  | 'maps'
  | 'weapons'
  | 'players'
  | 'knives'
  | 'audio'
  | 'fonts'
  | 'software'
  | 'original';

export interface CreditEntry {
  id: string;
  category: CreditCategory;
  title: string;
  author: string;
  license: string;
  licenseUrl?: string;
  sourceUrl?: string;
  /** repo paths this entry covers */
  files?: readonly string[];
  /** map manifest id, so manifest maps are not listed twice */
  mapId?: string;
  notes?: string;
}

export const CREDIT_CATEGORY_LABEL: Record<CreditCategory, string> = {
  maps: 'Maps',
  weapons: 'Weapon models and animation',
  players: 'Player models',
  knives: 'Knives',
  audio: 'Audio',
  fonts: 'Fonts',
  software: 'Software',
  original: 'Original WebStrafe work',
};

export const CREDIT_CATEGORY_ORDER: readonly CreditCategory[] = [
  'maps',
  'weapons',
  'players',
  'knives',
  'audio',
  'fonts',
  'software',
  'original',
];

const CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/';
const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';
const OFL = 'https://openfontlicense.org/open-font-license-official-text/';
const MIT = 'https://opensource.org/license/mit';

/** packed by tools/assets/pack-cc0.ts, baked into the map glbs */
function cc0Textures(...names: string[]): string[] {
  return names.flatMap((name) => ['albedo', 'normal'].map((kind) => `tools/blender/maps/textures/cc0/${name}_${kind}.webp`));
}

export const CREDITS: readonly CreditEntry[] = [
  {
    id: 'players-skin-ronin',
    category: 'players',
    title: '"Sci-FI Warrior Armor", the Ronin skin',
    author: 'Vasian-Digital3D',
    license: 'CC BY 4.0',
    licenseUrl: CC_BY,
    sourceUrl: 'https://sketchfab.com/3d-models/sci-fi-warrior-armor-9932cc103f2c4daf8aadfc340f04ac00',
    files: [
      'public/characters/skins/ronin.glb',
      'public/characters/skins/ronin_arms.glb',
      'public/characters/skins/ronin_color.webp',
      'public/characters/skins/ronin_normal.webp',
      'public/characters/skins/ronin_data.webp',
      'public/characters/skins/ronin_mask.webp',
    ],
    notes: 'Changed: re-posed and re-weighted onto the WebStrafe skeleton, first-person arms cut from it, textures packed into one atlas with paint masks, lods.',
  },
  {
    id: 'players-skin-sentinel',
    category: 'players',
    title: '"Security Cyborg", the Sentinel skin',
    author: 'fletcherkinnear',
    license: 'CC BY 4.0',
    licenseUrl: CC_BY,
    sourceUrl: 'https://sketchfab.com/3d-models/security-cyborg-94ea8c717c374e3fa8aaa7549235b323',
    files: [
      'public/characters/skins/sentinel.glb',
      'public/characters/skins/sentinel_arms.glb',
      'public/characters/skins/sentinel_color.webp',
      'public/characters/skins/sentinel_normal.webp',
      'public/characters/skins/sentinel_data.webp',
      'public/characters/skins/sentinel_mask.webp',
    ],
    notes: 'Changed: re-posed and re-weighted onto the WebStrafe skeleton, first-person arms cut from it, textures packed into one atlas with paint masks and less metal, lods. The rifle from the original scene is left out.',
  },
  {
    id: 'players-makehuman-body',
    category: 'players',
    title: 'Base human body under the armor (MakeHuman system assets, posed and skinned with the MPFB2 Blender add-on)',
    author: 'MakeHuman Community',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://static.makehumancommunity.org/about/license.html',
    files: ['public/characters/armor.glb'],
    notes: 'MPFB2 itself (GPL) is only used as a build tool; the assets it places are CC0.',
  },
  {
    id: 'players-ambientcg-materials',
    category: 'players',
    title: 'Metal027, Metal009, MetalPlates017A, Fabric004, Leather014 and Scratches005 surface detail, baked into the armor atlas',
    author: 'ambientCG',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://ambientcg.com',
    files: [
      'public/characters/armor_normal.webp',
      'public/characters/armor_orm.webp',
      'tools/blender/characters/textures/metal027_n.jpg',
      'tools/blender/characters/textures/metal009_n.jpg',
      'tools/blender/characters/textures/metalplates017a_n.jpg',
      'tools/blender/characters/textures/fabric004_n.jpg',
      'tools/blender/characters/textures/leather014_n.jpg',
      'tools/blender/characters/textures/scratches005.jpg',
    ],
  },
  {
    id: 'players-polyhaven-bi-stretch',
    category: 'players',
    title: 'Bi-stretch fabric (undersuit detail), baked into the armor atlas',
    author: 'Poly Haven',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/bi_stretch',
    files: ['tools/blender/characters/textures/bi_stretch_n.jpg', 'tools/blender/characters/textures/bi_stretch_r.jpg'],
  },
  {
    id: 'weapons-ambientcg-scratches005',
    category: 'weapons',
    title: 'Scratches005 (scratch mask, bake source for the Deagle and AWP wear)',
    author: 'ambientCG',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://ambientcg.com/view?id=Scratches005',
    files: ['tools/blender/weapons/textures/scratches.jpg'],
    notes: 'Opacity map downscaled to 1024 px, used only as a bake input.',
  },
  {
    id: 'weapons-ambientcg-metal009',
    category: 'weapons',
    title: 'Metal009 (brushed steel roughness, bake source for the gun metal)',
    author: 'ambientCG',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://ambientcg.com/view?id=Metal009',
    files: ['tools/blender/weapons/textures/brushed_steel_rough.jpg'],
    notes: 'Roughness map downscaled to 1024 px, used only as a bake input.',
  },
  {
    id: 'weapons-ambientcg-plastic012b',
    category: 'weapons',
    title: 'Plastic012B (scratched plastic roughness, bake source for polymer, rubber and matte finishes)',
    author: 'ambientCG',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://ambientcg.com/view?id=Plastic012B',
    files: ['tools/blender/weapons/textures/plastic_rough.jpg'],
    notes: 'Roughness map downscaled to 1024 px, used only as a bake input.',
  },
  {
    id: 'knives-ambientcg-detail',
    category: 'knives',
    title: 'Metal009, Metal027 and Scratches005, baked knife surface detail',
    author: 'ambientCG',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://ambientcg.com',
    files: [
      'tools/blender/characters/textures/metal009_r.jpg',
      'tools/blender/characters/textures/metal027_r.jpg',
      'tools/blender/characters/textures/scratches005.jpg',
      'tools/blender/knives/kbake.py',
    ],
    notes: 'Existing CC0 scan maps reused as offline roughness and scratch inputs; no Valve textures are included.',
  },
  {
    id: 'knives-cs2-inspiration',
    category: 'knives',
    title: 'Counter-Strike 2 knife designs and finishes: visual inspiration',
    author: 'Valve',
    license: 'Visual reference only; no Valve assets redistributed',
    sourceUrl: 'https://www.counter-strike.net/cs2',
    notes: 'WebStrafe knife models and textures are independently created using Counter-Strike 2 imagery as visual reference. WebStrafe is not affiliated with or endorsed by Valve.',
  },
  {
    id: 'audio-deagle-shot',
    category: 'audio',
    title: 'Magnum Research Desert Eagle',
    author: 'areniporgen',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/areniporgen/sounds/712310/',
    files: ['public/audio/deagle_shot.mp3'],
  },
  {
    id: 'audio-awp-shot',
    category: 'audio',
    title: 'Sniper Shot in Field 3 (M2010 Enhanced Sniper Rifle ESR)',
    author: 'qubodup',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/qubodup/sounds/855608/',
    files: ['public/audio/awp_shot.mp3'],
  },
  {
    id: 'audio-deagle-reload',
    category: 'audio',
    title: 'PistolReloadSound.wav',
    author: 'MaximBomba',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/MaximBomba/sounds/432139/',
    files: ['public/audio/deagle_reload.mp3'],
  },
  {
    id: 'audio-awp-reload',
    category: 'audio',
    title: 'Rifle-or-shotgun-reload.wav',
    author: 'MaximBomba',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/MaximBomba/sounds/432141/',
    files: ['public/audio/awp_reload.mp3'],
  },
  {
    id: 'font-rajdhani',
    category: 'fonts',
    title: 'Rajdhani',
    author: 'Indian Type Foundry',
    license: 'SIL Open Font License 1.1',
    licenseUrl: OFL,
    sourceUrl: 'https://fonts.google.com/specimen/Rajdhani',
  },
  {
    id: 'audio-knife-swings',
    category: 'audio',
    title: 'Knife Swing 1_4, 1_5 and 1_7',
    author: 'Joao_Janz',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/Joao_Janz/packs/27423/',
    files: ['public/audio/knife/slash-1.mp3', 'public/audio/knife/slash-2.mp3', 'public/audio/knife/slash-3.mp3',
      'public/audio/knife/stab-1.mp3', 'public/audio/knife/stab-2.mp3', 'public/audio/knife/stab-3.mp3',
      'public/audio/knife/flick-1.mp3', 'public/audio/knife/flick-2.mp3', 'public/audio/knife/flick-3.mp3'],
    notes: 'Freesound 485266, 485265 and 485269. Recorded knife swishes, trimmed, level matched and aligned to the attack cues.',
  },
  {
    id: 'audio-knife-balisong',
    category: 'audio',
    title: 'Butterfly Knife',
    author: 'funkyboiii123',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/funkyboiii123/sounds/853769/',
    files: ['public/audio/knife/balisong-1.mp3', 'public/audio/knife/balisong-2.mp3', 'public/audio/knife/balisong-3.mp3'],
    notes: 'Three contacts from a recording of a training butterfly knife.',
  },
  {
    id: 'audio-knife-folder',
    category: 'audio',
    title: 'Pocket Knife Opening',
    author: 'mmasonghi',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/mmasonghi/sounds/321811/',
    files: ['public/audio/knife/open-1.mp3', 'public/audio/knife/open-2.mp3', 'public/audio/knife/open-3.mp3', 'public/audio/knife/close.mp3'],
    notes: 'Three opening takes and a quieter, filtered contact used for closing.',
  },
  {
    id: 'audio-knife-switch',
    category: 'audio',
    title: 'SW604 Knife Flick',
    author: 'Rolly-SFX',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/Rolly-SFX/sounds/528710/',
    files: ['public/audio/knife/switch-open.mp3'],
    notes: 'A recorded assisted opening, used for the Stiletto snap.',
  },
  {
    id: 'audio-knife-cloth',
    category: 'audio',
    title: 'Knife on Jeans.wav',
    author: 'bassoonrckr',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/bassoonrckr/sounds/329358/',
    files: ['public/audio/knife/cloth-1.mp3', 'public/audio/knife/cloth-2.mp3'],
    notes: 'Short cloth contacts, used quietly under draws, catches and inspect movement.',
  },
  {
    id: 'audio-knife-draw',
    category: 'audio',
    title: 'Schwing 1',
    author: 'magnuswaker',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/magnuswaker/sounds/524215/',
    files: ['public/audio/knife/draw-fixed-1.mp3', 'public/audio/knife/draw-fixed-2.mp3',
      'public/audio/knife/draw-ring-1.mp3', 'public/audio/knife/draw-ring-2.mp3'],
    notes: 'Recorded steel scrape, trimmed and retimed for fixed blades and ring knives.',
  },
  {
    id: 'audio-knife-impact-body',
    category: 'audio',
    title: 'Knife Stabs into Foam Block',
    author: 'CHallSmith',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/CHallSmith/sounds/870740/',
    files: ['public/audio/knife/flesh-1.mp3', 'public/audio/knife/flesh-2.mp3', 'public/audio/knife/flesh-3.mp3',
      'public/audio/knife/catch-1.mp3', 'public/audio/knife/catch-2.mp3'],
    notes: 'Prop foley used for hit bodies and quieter soft catch contacts.',
  },
  {
    id: 'audio-knife-impact-hard',
    category: 'audio',
    title: 'Knife scrape and hit',
    author: 'draftcraft',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/draftcraft/sounds/434338/',
    files: ['public/audio/knife/wall-1.mp3', 'public/audio/knife/wall-2.mp3', 'public/audio/knife/wall-3.mp3'],
    notes: 'Blade-to-anvil recordings, trimmed to short hard-surface impacts.',
  },
  {
    id: 'audio-knife-withdraw',
    category: 'audio',
    title: 'Knife Stab Pull.wav',
    author: 'neilsher',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://freesound.org/people/neilsher/sounds/411742/',
    files: ['public/audio/knife/withdraw.mp3'],
    notes: 'The short withdrawal section of the melon foley, excluding the initial table impact.',
  },
  {
    id: 'font-space-mono',
    category: 'fonts',
    title: 'Space Mono',
    author: 'Colophon Foundry (The Space Mono Project Authors)',
    license: 'SIL Open Font License 1.1',
    licenseUrl: OFL,
    sourceUrl: 'https://fonts.google.com/specimen/Space+Mono',
  },
  {
    id: 'font-barlow-semi-condensed',
    category: 'fonts',
    title: 'Barlow Semi Condensed',
    author: 'Jeremy Tribby (The Barlow Project Authors)',
    license: 'SIL Open Font License 1.1',
    licenseUrl: OFL,
    sourceUrl: 'https://fonts.google.com/specimen/Barlow+Semi+Condensed',
    notes: 'Used for hud numbers and body text because it has tabular figures.',
  },
  {
    id: 'lib-three',
    category: 'software',
    title: 'three.js',
    author: 'mrdoob and contributors',
    license: 'MIT',
    licenseUrl: MIT,
    sourceUrl: 'https://threejs.org/',
  },
  {
    id: 'lib-three-mesh-bvh',
    category: 'software',
    title: 'three-mesh-bvh',
    author: 'Garrett Johnson',
    license: 'MIT',
    licenseUrl: MIT,
    sourceUrl: 'https://github.com/gkjohnson/three-mesh-bvh',
  },
  {
    id: 'lib-lucide',
    category: 'software',
    title: 'Lucide icons',
    author: 'Lucide contributors and Cole Bemis (Feather-derived icons)',
    license: 'ISC / MIT',
    licenseUrl: 'https://lucide.dev/license',
    sourceUrl: 'https://lucide.dev/',
  },
  {
    id: 'lib-idb',
    category: 'software',
    title: 'idb',
    author: 'Jake Archibald',
    license: 'ISC',
    licenseUrl: 'https://opensource.org/license/isc-license-txt',
    sourceUrl: 'https://github.com/jakearchibald/idb',
  },
  {
    id: 'lib-supabase',
    category: 'software',
    title: 'supabase-js',
    author: 'Supabase',
    license: 'MIT',
    licenseUrl: MIT,
    sourceUrl: 'https://github.com/supabase/supabase-js',
  },
  {
    id: 'lib-ws',
    category: 'software',
    title: 'ws',
    author: 'Einar Otto Stangvik and contributors',
    license: 'MIT',
    licenseUrl: MIT,
    sourceUrl: 'https://github.com/websockets/ws',
  },
  {
    id: 'textures-polyhaven-tuytel',
    category: 'maps',
    title: '"White Sandstone Blocks 02", "Floor Tiles 02" and "Yellow Plaster", dressed stone, paving and plaster in the maps',
    author: 'Rob Tuytel (Poly Haven)',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/white_sandstone_blocks_02',
    files: cc0Textures('limestone', 'travertine', 'plaster'),
    notes: 'Other sources: https://polyhaven.com/a/floor_tiles_02, https://polyhaven.com/a/yellow_plaster. Resized, ambient occlusion painted into the colour.',
  },
  {
    id: 'textures-polyhaven-planks',
    category: 'maps',
    title: '"Weathered Brown Planks", crates, doors and shutters in the maps',
    author: 'Dimitrios Savva (photography) and Rico Cilliers (processing), Poly Haven',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/weathered_brown_planks',
    files: cc0Textures('planks'),
    notes: 'Resized, ambient occlusion painted into the colour.',
  },
  {
    id: 'textures-polyhaven-kumar',
    category: 'maps',
    title: '"Clay Roof Tiles 02", "Rusty Metal 04", "Marble Cliff 05", "Marble Cliff 03" and "Rock Wall 16", roofs, ironwork and cliffs in the maps',
    author: 'Amal Kumar (Poly Haven)',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/clay_roof_tiles_02',
    files: cc0Textures('terracotta', 'steel', 'alpine', 'quarry', 'basalt'),
    notes: 'Other sources: https://polyhaven.com/a/rusty_metal_04, https://polyhaven.com/a/marble_cliff_05, https://polyhaven.com/a/marble_cliff_03, https://polyhaven.com/a/rock_wall_16. Resized, ambient occlusion painted into the colour.',
  },
  {
    id: 'textures-polyhaven-granite',
    category: 'maps',
    title: '"Granite Tile", polished surf ramp stone',
    author: 'Charlotte Baglioni (Poly Haven)',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/granite_tile',
    files: cc0Textures('slate'),
    notes: 'Resized and lightened, ambient occlusion painted into the colour.',
  },
  {
    id: 'textures-polyhaven-gravel',
    category: 'maps',
    title: '"Stadium Limestone Gravel Floor", courtyard ground in the maps',
    author: 'Dimitrios Savva (Poly Haven)',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/stadium_limestone_gravel_floor',
    files: cc0Textures('gravel'),
    notes: 'Resized, ambient occlusion painted into the colour.',
  },
  {
    id: 'sky-cascade',
    category: 'maps',
    title: '"Evening Road 01 (Pure Sky)", the sky over Cascade',
    author: 'Sergej Majboroda (original) and Jarod Guest (sky edits), Poly Haven',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/evening_road_01_puresky',
    files: ['public/maps/surf_cascade/sky.webp'],
    notes: 'Upper half only, turned to the map sun, range compressed to 8 bits.',
  },
  {
    id: 'sky-ochrecut',
    category: 'maps',
    title: '"Kloofendal 48d Partly Cloudy (Pure Sky)", the sky over Ochre Cut',
    author: 'Greg Zaal (original) and Jarod Guest (sky edits), Poly Haven',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky',
    files: ['public/maps/aim_ochrecut/sky.webp'],
    notes: 'Upper half only, turned to the map sun, range compressed to 8 bits.',
  },
  {
    id: 'sky-emberdrift',
    category: 'maps',
    title: '"Table Mountain 1 (Pure Sky)", the sky over Emberdrift',
    author: 'Greg Zaal (original) and Jarod Guest (sky edits), Poly Haven',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    sourceUrl: 'https://polyhaven.com/a/table_mountain_1_puresky',
    files: ['public/maps/bhop_emberdrift/sky.webp'],
    notes: 'Upper half only, turned to the map sun, range compressed to 8 bits.',
  },
  {
    id: 'original-knives',
    category: 'original',
    title: 'All 20 procedural knives',
    author: 'WebStrafe',
    license: 'Original work',
    files: ['src/cosmetics/ProceduralKnife.ts', 'src/combat/knives.ts'],
  },
  {
    id: 'original-sfx',
    category: 'original',
    title: 'Procedural sound effects (movement, knife, bolt, slide, confirms, UI)',
    author: 'WebStrafe',
    license: 'Original work',
    files: ['src/audio/ProceduralSfx.ts'],
  },
  {
    id: 'original-ui',
    category: 'original',
    title: 'HUD, menu, crosshair, logo mark and weapon icons',
    author: 'WebStrafe',
    license: 'Original work',
    files: ['src/ui/hud/icons.ts', 'src/ui/brand.ts', 'public/favicon.svg'],
  },
  {
    id: 'original-maps',
    category: 'original',
    title: 'Prismline, Lumen, Cascade, Vanta, Emberdrift, Ochre Cut and the movement test scene (built by our Blender scripts in tools/blender/maps)',
    author: 'WebStrafe',
    license: 'Original work',
    files: [
      'public/maps/surf_prismline/scene.glb',
      'public/maps/surf_lumen/scene.glb',
      'public/maps/surf_cascade/scene.glb',
      'public/maps/surf_vanta/scene.glb',
      'public/maps/bhop_emberdrift/scene.glb',
      'public/maps/aim_ochrecut/scene.glb',
      'public/maps/movement_test_scene/scene.glb',
    ],
  },
  {
    id: 'original-viewmodels',
    category: 'original',
    title: 'First-person arms, wristwatch, Deagle, AWP and katana (built by our Blender scripts in tools/blender)',
    author: 'WebStrafe',
    license: 'Original work',
    files: ['public/viewmodels/v2/arms.glb', 'public/viewmodels/v2/deagle.glb', 'public/viewmodels/v2/awp.glb', 'public/viewmodels/v2/katana.glb'],
  },
  {
    id: 'original-players',
    category: 'original',
    title: 'Procedural player models',
    author: 'WebStrafe',
    license: 'Original work',
    files: ['src/multiplayer/ProceduralPlayer.ts'],
  },
  {
    id: 'original-armor',
    category: 'original',
    title: 'Strafe, Anvil, Vector, Quill and Edge armor sets (built by our Blender scripts in tools/blender/characters)',
    author: 'WebStrafe',
    license: 'Original work',
    files: ['public/characters/armor.glb', 'tools/blender/characters/armor_sets.py', 'tools/blender/characters/edge_set.py'],
  },
  {
    id: 'original-cosmetics',
    category: 'original',
    title: 'Placeholder gloves, knife and textures',
    author: 'WebStrafe',
    license: 'CC0 1.0',
    licenseUrl: CC0,
    files: ['public/cosmetics/models/gloves_placeholder.glb', 'public/cosmetics/models/knife_placeholder.glb'],
  },
];

export function creditsByCategory(entries: readonly CreditEntry[] = CREDITS): Array<[CreditCategory, CreditEntry[]]> {
  return CREDIT_CATEGORY_ORDER
    .map((category) => [category, entries.filter((entry) => entry.category === category)] as [CreditCategory, CreditEntry[]])
    .filter(([, list]) => list.length > 0);
}

export function renderCreditsMarkdown(entries: readonly CreditEntry[] = CREDITS): string {
  const lines: string[] = [
    '# Credits',
    '',
    'Generated from `src/credits.ts` (run `npx tsx tools/generate-credits.ts`). The same',
    'list is shown in the in-game Credits tab. Maps added to `public/maps/manifest.json`',
    'without an entry here are still credited in-game from their manifest fields.',
    '',
    'WebStrafe does not ship Valve or Counter-Strike assets. Anything not listed',
    'below is original WebStrafe work.',
  ];
  for (const [category, list] of creditsByCategory(entries)) {
    lines.push('', `## ${CREDIT_CATEGORY_LABEL[category]}`, '');
    for (const entry of list) {
      const title = entry.sourceUrl ? `[${entry.title}](${entry.sourceUrl})` : entry.title;
      const license = entry.licenseUrl ? `[${entry.license}](${entry.licenseUrl})` : entry.license;
      lines.push(`- ${title} by ${entry.author}. License: ${license}.`);
      if (entry.files && entry.files.length > 0) {
        lines.push(`  Files: ${entry.files.map((file) => `\`${file}\``).join(', ')}.`);
      }
      if (entry.notes) {
        lines.push(`  ${entry.notes}`);
      }
    }
  }
  lines.push('');
  return lines.join('\n');
}

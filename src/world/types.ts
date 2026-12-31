import type { Object3D, Texture, Vector3 } from 'three';
import type { SourceCvars } from '../movement/types';
import type { TerrainTextures } from '../render/terrainMaterial';
import type { SH9ProbeField } from './sh9Probes';

export interface MapSpawn {
  position: [number, number, number];
  yawDeg?: number;
  /** arena maps: which half of the map the spawn belongs to. bots use the half opposite spawns[0] */
  side?: string;
}

export type MapTriggerType = 'start' | 'checkpoint' | 'teleport' | 'finish';

export interface MapTrigger {
  id: string;
  type: MapTriggerType;
  /** axis aligned volume in world space (three.js, y up), tested against the feet */
  min: [number, number, number];
  max: [number, number, number];
  /** where start/checkpoint set the respawn, or where a teleport sends you */
  target?: { position: [number, number, number]; yawDeg?: number };
  stage?: number;
}

export interface MapSkyClouds {
  color?: string;
  shadow?: string;
  /** 0..1, share of the sky covered */
  coverage?: number;
  scale?: number;
  /** drift speed in noise units per second */
  speed?: number;
  /** how high above the horizon the layer fades in (0..1 of the view elevation) */
  height?: number;
}

export interface MapSkyConfig {
  zenith?: string;
  horizon?: string;
  ground?: string;
  /** curve of the horizon to zenith blend, lower values keep the horizon colour longer */
  exponent?: number;
  sunSizeDeg?: number;
  sunGlow?: number;
  sunHaze?: number;
  clouds?: MapSkyClouds;
  /**
   * photographed sky instead of the gradient dome: the upper half of an hdr
   * equirect, packed by tools/assets/pack-cc0.ts. the colours above still
   * set the ground, and the dome when the image can't be loaded
   */
  panorama?: { path: string; intensity?: number; tint?: string };
}

export interface MapLightmapConfig {
  path: string;
  /** meshes whose name contains this string use the lightmap; omit for the default */
  match?: string;
  /** wear and dirt over the same uvs, multiplies the surface: srgb of half the factor */
  weather?: string;
}

export interface MapEnvironmentConfig {
  sky?: MapSkyConfig;
  /** flat background colour for maps without a sky */
  background?: string;
  sun?: {
    /** direction towards the sun, world space */
    direction?: [number, number, number];
    color?: string;
    intensity?: number;
  };
  hemi?: { sky?: string; ground?: string; intensity?: number };
  fog?: { color?: string; near?: number; far?: number };
  exposure?: number;
  lightmaps?: MapLightmapConfig[];
  lightMapIntensity?: number;
  /**
   * 'full' (default): the lightmap holds every light and is drawn unlit.
   * 'indirect': rgb is sky and bounce light only, alpha is the sun's baked
   * visibility, and the sun is added live on top.
   */
  lightmapMode?: 'full' | 'indirect';
  /** multiplier on baked indirect light, 'indirect' mode only */
  indirectIntensity?: number;
  /**
   * hue shift for baked indirect light ('indirect' mode), normalised to keep its
   * brightness, e.g. a cool tint for shade under a warm baked sky. sunlit
   * surfaces keep the live sun's color
   */
  indirectTint?: string;
  /** sky light and reflections on players and weapons */
  envIntensity?: number;
  /** color grade overrides, see src/render/grade.ts */
  grade?: {
    exposure?: number;
    contrast?: number;
    saturation?: number;
    temperature?: number;
    tint?: number;
    vignette?: number;
    bloom?: number;
    bloomThreshold?: number;
    /** light shafts around the sun, 0 (default) = off */
    shafts?: number;
    /** warm light and cool shadows from the film lut, 0 (default) = off, 1 = full */
    look?: number;
  };
  /** distance haze that glows towards the sun, on top of `fog` */
  haze?: {
    /** glow added to the fog colour when looking at the sun, linear light */
    sunColor?: string;
    sunStrength?: number;
    /** mist pooling in low ground: full below `low`, gone above `high` (world y, metres) */
    mist?: { low?: number; high?: number; density?: number };
  };
  /**
   * ground around the map (meshes with the material `terrain`): the brightness of
   * aerial photo times baked light over `scale`, its colour at full brightness (`hue`),
   * and a tiling detail layer (r rock, g grass, b scree)
   */
  terrain?: { map: string; hue: string; detail: string; scale: number };
  /** light grid for players and weapons, see sh9Probes.ts */
  probes?: string;
}

export interface MapMeta {
  id: string;
  name: string;
  author: string;
  source: string;
  license: string;
  attribution?: string;
  /** what the map is built for: movement runs, fights, or both */
  modes?: ('surf' | 'combat')[];
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  /** full run time of the headless test rider, a reference for the run timer */
  parTimeMs?: number;
  goalY?: number;
  goalPad?: {
    center: [number, number, number];
    radius: number;
    tolerance?: number;
  };
  spawns?: MapSpawn[];
  triggers?: MapTrigger[];
  environment?: MapEnvironmentConfig;
  sceneScale?: number;
  notes?: string;
  /**
   * movement cvar overrides for this map, e.g. { "sv_airaccelerate": 150 } for
   * surf. validated by MovementController.applyMapCvars, bad entries are ignored.
   */
  cvars?: Partial<SourceCvars>;
}

export interface MapManifestEntry {
  id: string;
  name: string;
  author: string;
  source: string;
  license: string;
  scenePath: string;
  collisionPath?: string;
  metaPath: string;
  thumbnailPath?: string;
  modes?: ('surf' | 'combat')[];
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
}

export interface MapManifest {
  maps: MapManifestEntry[];
}

export interface LoadedMap {
  entry: MapManifestEntry;
  meta: MapMeta;
  sceneRoot: Object3D;
  collisionRoot: Object3D;
  spawnPosition: Vector3;
  spawnYawDeg: number;
  /** textures listed in meta.environment.lightmaps, same order (null when one failed to load) */
  lightmaps?: Array<Texture | null>;
  /** meta.environment.sky.panorama, decoded; null when the map has none or it failed to load */
  sky?: Texture | null;
  /** `weather` of each lightmap, same order */
  weather?: Array<Texture | null>;
  terrain?: TerrainTextures | null;
  /** baked light in the air, null when the map has none */
  probes?: SH9ProbeField | null;
}

export interface CustomMapRecord {
  id: string;
  name: string;
  blob: Blob;
  meta?: MapMeta;
}

import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  PMREMGenerator,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  type ShaderMaterial,
  SphereGeometry,
  Texture,
  TextureLoader,
  ImageBitmapLoader,
  Vector3,
  Triangle,
  type BufferGeometry,
  type Camera,
  type Material,
  type Object3D,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import type { LoadedMap, MapEnvironmentConfig, MapLightmapConfig, MapMeta } from './types';
import { DEFAULT_GRADE, inverseGrade, resolveGrade, type ColorGrade } from '../render/grade';
import { textureTranscoder } from '../assets/gltfLoader';
import { NormalFromAlbedo } from '../render/NormalFromAlbedo';
import { QUALITY_PRESETS, type QualityPreset } from '../render/quality';
import { AerialHaze, type HazeSettings } from '../render/aerialHaze';
import { createPanoramaUniforms, createSkyMaterial } from '../render/skyMaterial';
import { buildWaterMaterial, createWaterUniforms, smoothNormals } from '../render/waterMaterials';
import { renderShoreMap, type ShoreMap } from '../render/shoreMap';
import { buildTerrainMaterial, type TerrainTextures } from '../render/terrainMaterial';
import { buildBakedMaterial, buildFullBakeMaterial } from '../render/worldMaterials';
import { SH9ProbeField } from './sh9Probes';

export interface ResolvedSky {
  zenith: Color;
  horizon: Color;
  ground: Color;
  exponent: number;
  sunSizeDeg: number;
  sunGlow: number;
  sunHaze: number;
  clouds: {
    color: Color;
    shadow: Color;
    coverage: number;
    scale: number;
    speed: number;
    height: number;
  };
  panorama: { path: string; intensity: number; tint: Color } | null;
}

/**
 * 'full': the lightmap holds every light (the v2 bakes), drawn unlit.
 * 'indirect': rgb holds sky and bounce light, alpha the sun's visibility; the
 * sun itself is live so normal maps, specular and player shadows work.
 */
export type LightmapMode = 'full' | 'indirect';

export interface ResolvedEnvironment {
  background: Color;
  sky: ResolvedSky | null;
  sunDirection: Vector3;
  sunColor: Color;
  sunIntensity: number;
  hemiSky: Color;
  hemiGround: Color;
  hemiIntensity: number;
  /** extra rim light, only used by the default look of maps without an environment */
  fillIntensity: number;
  fogColor: Color;
  fogNear: number;
  fogFar: number;
  exposure: number;
  lightmaps: MapLightmapConfig[];
  lightMapIntensity: number;
  lightmapMode: LightmapMode;
  /** multiplier on baked indirect light in 'indirect' mode */
  indirectIntensity: number;
  /** linear rgb gains on baked indirect light, luminance 1 */
  indirectTint: Color;
  /** sky light and reflections on players and weapons */
  envIntensity: number;
  grade: ColorGrade;
  /** glow and valley mist on top of the fog, null keeps the plain fog */
  haze: HazeSettings | null;
  terrain: { map: string; hue: string; detail: string; scale: number } | null;
  /** path of the light grid */
  probes: string | null;
}

const DEFAULT_BACKGROUND = '#9ab9d5';

function finite(value: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** scales a (linear) color so its luminance is 1, a pure hue shift when used as gains */
export function unitLuminance(c: Color): Color {
  const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return luma > 1e-4 ? c.multiplyScalar(1 / luma) : new Color(1, 1, 1);
}

function color(value: unknown, fallback: string): Color {
  if (typeof value === 'string') {
    try {
      return new Color(value);
    } catch {
      // fall through to the default
    }
  }
  return new Color(fallback);
}

function resolveHaze(config: NonNullable<MapEnvironmentConfig['haze']>): HazeSettings {
  const { mist } = config;
  const low = finite(mist?.low, 0);
  return {
    sunColor: color(config.sunColor, '#ffffff').multiplyScalar(finite(config.sunStrength, 0.5, 0, 20)),
    mist: mist ? { low, high: Math.max(low + 1, finite(mist.high, low + 20)), density: finite(mist.density, 0.5, 0, 1) } : null,
  };
}

/**
 * turns an optional meta.json `environment` block into complete values. maps
 * without one get the look the game always had (flat blue sky, hemi + sun + fill).
 */
export function resolveEnvironment(config?: MapEnvironmentConfig): ResolvedEnvironment {
  if (!config) {
    return {
      background: new Color(DEFAULT_BACKGROUND),
      sky: null,
      sunDirection: new Vector3(80, 140, 40).normalize(),
      sunColor: new Color('#ffffff'),
      sunIntensity: 1.35,
      hemiSky: new Color(0xdaf0ff),
      hemiGround: new Color(0x4c6a81),
      hemiIntensity: 1.05,
      fillIntensity: 0.45,
      fogColor: new Color(DEFAULT_BACKGROUND),
      fogNear: 140,
      fogFar: 1400,
      exposure: 1,
      lightmaps: [],
      lightMapIntensity: 1,
      lightmapMode: 'full',
      indirectIntensity: 1,
      indirectTint: new Color(1, 1, 1),
      envIntensity: 1,
      grade: resolveGrade(undefined, 1),
      haze: null,
      terrain: null,
      probes: null,
    };
  }
  const skyConfig = config.sky;
  const horizonFallback = typeof config.fog?.color === 'string' ? config.fog.color : DEFAULT_BACKGROUND;
  const sky: ResolvedSky | null = skyConfig
    ? {
        zenith: color(skyConfig.zenith, '#4f7fbf'),
        horizon: color(skyConfig.horizon, horizonFallback),
        ground: color(skyConfig.ground, '#5a5f66'),
        exponent: finite(skyConfig.exponent, 0.6, 0.05, 8),
        sunSizeDeg: finite(skyConfig.sunSizeDeg, 1.6, 0.1, 20),
        sunGlow: finite(skyConfig.sunGlow, 0.35, 0, 4),
        sunHaze: finite(skyConfig.sunHaze, 0.18, 0, 4),
        clouds: {
          color: color(skyConfig.clouds?.color, '#ffffff'),
          shadow: color(skyConfig.clouds?.shadow, '#9aa6b8'),
          coverage: finite(skyConfig.clouds?.coverage, 0, 0, 1),
          scale: finite(skyConfig.clouds?.scale, 1, 0.05, 20),
          speed: finite(skyConfig.clouds?.speed, 0.005, -1, 1),
          height: finite(skyConfig.clouds?.height, 0.3, 0.01, 1),
        },
        panorama: typeof skyConfig.panorama?.path === 'string' && skyConfig.panorama.path.length > 0
          ? {
              path: skyConfig.panorama.path,
              intensity: finite(skyConfig.panorama.intensity, 1, 0.01, 20),
              tint: color(skyConfig.panorama.tint, '#ffffff'),
            }
          : null,
      }
    : null;
  const dir = config.sun?.direction;
  const sunDirection = Array.isArray(dir) && dir.length === 3 && dir.every((v) => Number.isFinite(v))
    && Math.hypot(dir[0], dir[1], dir[2]) > 1e-6
    ? new Vector3(dir[0], dir[1], dir[2]).normalize()
    : new Vector3(80, 140, 40).normalize();
  const fogColor = color(config.fog?.color, sky ? `#${sky.horizon.getHexString()}` : DEFAULT_BACKGROUND);
  const fogNear = finite(config.fog?.near, 140, 0);
  const lightmaps = Array.isArray(config.lightmaps)
    ? config.lightmaps.filter((entry) => entry && typeof entry.path === 'string' && entry.path.length > 0)
    : [];
  const exposure = finite(config.exposure, 1, 0.05, 8);
  return {
    background: color(config.background, `#${fogColor.getHexString()}`),
    sky,
    sunDirection,
    sunColor: color(config.sun?.color, '#ffffff'),
    sunIntensity: finite(config.sun?.intensity, 1.35, 0, 50),
    hemiSky: color(config.hemi?.sky, '#daf0ff'),
    hemiGround: color(config.hemi?.ground, '#4c6a81'),
    hemiIntensity: finite(config.hemi?.intensity, 1.05, 0, 50),
    fillIntensity: 0,
    fogColor,
    fogNear,
    fogFar: Math.max(fogNear + 1, finite(config.fog?.far, 1400, 1)),
    exposure,
    lightmaps,
    lightMapIntensity: finite(config.lightMapIntensity, Math.PI, 0, 100),
    lightmapMode: config.lightmapMode === 'indirect' ? 'indirect' : 'full',
    indirectIntensity: finite(config.indirectIntensity, 1, 0, 8),
    indirectTint: unitLuminance(color(config.indirectTint, '#ffffff')),
    envIntensity: finite(config.envIntensity, 1, 0, 8),
    grade: resolveGrade(config.grade, exposure),
    haze: config.haze ? resolveHaze(config.haze) : null,
    terrain: config.terrain && [config.terrain.map, config.terrain.hue, config.terrain.detail].every((file) => typeof file === 'string')
      ? { map: config.terrain.map, hue: config.terrain.hue, detail: config.terrain.detail, scale: finite(config.terrain.scale, 1, 0.01, 100) }
      : null,
    probes: typeof config.probes === 'string' && config.probes.length > 0 ? config.probes : null,
  };
}

/** which entry of `lightmaps` a mesh uses: the first whose `match` is in its name, else the default */
export function lightmapIndexForMesh(name: string, lightmaps: readonly MapLightmapConfig[]): number {
  const matched = lightmaps.findIndex((entry) => typeof entry.match === 'string' && entry.match.length > 0 && name.includes(entry.match));
  if (matched >= 0) {
    return matched;
  }
  return lightmaps.findIndex((entry) => !entry.match);
}

/** paths in meta.json are site absolute (/maps/...) or relative to the meta file */
export function resolveMapAssetPath(path: string, metaPath: string): string {
  if (/^([a-z]+:)?\/\//i.test(path) || path.startsWith('/') || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  const slash = metaPath.lastIndexOf('/');
  return `${slash >= 0 ? metaPath.slice(0, slash + 1) : ''}${path}`;
}

/**
 * decodes the lightmaps a map lists in its meta. they are sampled through the
 * second uv set (GLTFLoader names TEXCOORD_1 `uv1`) and keep gltf orientation.
 * a failed lightmap is skipped so the map still loads with real-time lighting.
 */
export async function decodeMapLightmaps(
  meta: MapMeta,
  files: ReadonlyMap<string, ArrayBuffer>,
  onLog?: (message: string) => void,
): Promise<Array<Texture | null>> {
  return Promise.all(resolveEnvironment(meta.environment).lightmaps.map(({ path }) => decodeLightmap(path, files, onLog)));
}

/** the `weather` layer of each lightmap, same order; a map without one keeps its clean surfaces */
export async function decodeMapWeather(
  meta: MapMeta,
  files: ReadonlyMap<string, ArrayBuffer>,
  onLog?: (message: string) => void,
): Promise<Array<Texture | null>> {
  return Promise.all(resolveEnvironment(meta.environment).lightmaps.map(({ weather }) => (weather ? decodeLightmap(weather, files, onLog) : null)));
}

/** light, colour and detail of the ground around the map, null when it has none or one is missing */
export async function decodeMapTerrain(
  meta: MapMeta,
  files: ReadonlyMap<string, ArrayBuffer>,
  onLog?: (message: string) => void,
): Promise<TerrainTextures | null> {
  const terrain = resolveEnvironment(meta.environment).terrain;
  if (!terrain) return null;
  const [lit, hue, detail] = await Promise.all([terrain.map, terrain.hue, terrain.detail].map((file) => decodeStored(file, files, onLog)));
  if (!lit || !hue || !detail) return null;
  detail.colorSpace = NoColorSpace;
  detail.wrapS = RepeatWrapping;
  detail.wrapT = RepeatWrapping;
  // the land is mostly seen at a grazing angle, there the scan would smear
  detail.anisotropy = 4;
  return { lit, hue, detail, scale: terrain.scale };
}

export function decodeMapProbes(
  meta: MapMeta,
  files: ReadonlyMap<string, ArrayBuffer>,
  onLog?: (message: string) => void,
): SH9ProbeField | null {
  const path = resolveEnvironment(meta.environment).probes;
  const bytes = path ? files.get(path) : undefined;
  if (!bytes) return null;
  try {
    return SH9ProbeField.parse(bytes);
  } catch (error) {
    onLog?.(`[MapEnvironment] probes ${path} failed to decode: ${String(error)}`);
    return null;
  }
}

async function decodeLightmap(path: string, files: ReadonlyMap<string, ArrayBuffer>, onLog?: (message: string) => void): Promise<Texture | null> {
  const texture = await decodeStored(path, files, onLog);
  if (texture) texture.channel = 1;
  return texture;
}

async function decodeStored(path: string, files: ReadonlyMap<string, ArrayBuffer>, onLog?: (message: string) => void): Promise<Texture | null> {
  const bytes = files.get(path);
  if (!bytes) return null;
  const ktx2 = textureTranscoder();
  try {
    // gpu compressed, srgb rgb and linear alpha come from the file itself
    const texture = path.endsWith('.ktx2') && ktx2
      ? await new Promise<Texture>((resolve, reject) => ktx2.parse(bytes, resolve, reject))
      : await decodeImage(bytes, false);
    texture.name = path;
    return texture;
  } catch (error) {
    onLog?.(`[MapEnvironment] ${path} failed to decode: ${String(error)}`);
    return null;
  }
}

async function decodeImage(bytes: ArrayBuffer, flip: boolean): Promise<Texture> {
  // a lightmap's alpha channel carries sun visibility, so the rgb must not be premultiplied
  // by it on decode. ImageBitmap with premultiplyAlpha 'none' guarantees that.
  const bitmap = typeof createImageBitmap === 'function';
  const loader = bitmap
    ? new ImageBitmapLoader().setOptions({ imageOrientation: flip ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    : new TextureLoader();
  const url = URL.createObjectURL(new Blob([bytes]));
  try {
    const loaded = await loader.loadAsync(url);
    const texture = loaded instanceof Texture ? loaded : new Texture(loaded as ImageBitmap);
    // a bitmap is flipped while it decodes, webgl can't do it on upload
    texture.flipY = flip && !bitmap;
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * the map's photographed sky, see render/skyMaterial for how it is stored. null
 * without one or when it failed, then the gradient dome takes its place.
 */
export async function decodeMapSky(
  meta: MapMeta,
  files: ReadonlyMap<string, ArrayBuffer>,
  onLog?: (message: string) => void,
): Promise<Texture | null> {
  const path = resolveEnvironment(meta.environment).sky?.panorama?.path;
  const bytes = path ? files.get(path) : undefined;
  if (!path || !bytes) return null;
  try {
    const texture = await decodeImage(bytes, true);
    texture.name = path;
    texture.wrapS = RepeatWrapping;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    return texture;
  } catch (error) {
    onLog?.(`[MapEnvironment] sky ${path} failed to decode: ${String(error)}`);
    return null;
  }
}

function hdr(display: Color, grade: ColorGrade): Vector3 {
  const c = inverseGrade(display, grade);
  return new Vector3(c.r, c.g, c.b);
}

/** how far the shadow box reaches around the camera, metres */
const SHADOW_EXTENT_M = 26;

/**
 * per-map sky, fog, grade, lights and lightmaps. GameApp owns one and calls
 * {@link apply} whenever a map is activated and {@link update} every frame.
 *
 * sky maps light players and weapons with a live sun plus an environment map
 * captured from the sky; the hemisphere light only stays for maps without one.
 */
export class MapEnvironment {
  private readonly hemi = new HemisphereLight();
  private readonly sun = new DirectionalLight();
  private readonly fill = new DirectionalLight(0xc7e8ff, 0.45);
  private readonly skyMaterial: ShaderMaterial;
  private readonly skyMesh: Mesh;
  private readonly envScene = new Scene();
  private readonly envSky: Mesh;
  private envTarget: WebGLRenderTarget | null = null;
  private readonly normals: NormalFromAlbedo;
  private readonly haze = new AerialHaze();
  private readonly panorama = createPanoramaUniforms();
  private readonly water = createWaterUniforms();
  private readonly waterMaterials: ShaderMaterial[] = [];
  private shore: ShoreMap | null = null;
  private cloudSpeed = 0;
  private elapsed = 0;
  private resolved: ResolvedEnvironment = resolveEnvironment();
  private preset: QualityPreset = QUALITY_PRESETS.high;
  private map: LoadedMap | null = null;
  private readonly tmp = new Vector3();

  constructor(private readonly scene: Scene, private readonly renderer: WebGLRenderer) {
    this.sun.castShadow = false;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.fill.position.set(-70, 40, -80);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.fill);
    this.skyMaterial = createSkyMaterial(this.panorama, this.haze);
    this.skyMesh = new Mesh(new SphereGeometry(50, 48, 24), this.skyMaterial);
    this.skyMesh.name = 'MapSkyDome';
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -1000;
    this.skyMesh.visible = false;
    this.scene.add(this.skyMesh);
    this.envSky = new Mesh(this.skyMesh.geometry, createSkyMaterial(this.panorama, this.haze));
    this.envSky.frustumCulled = false;
    this.envScene.add(this.envSky);
    this.normals = new NormalFromAlbedo(renderer);
    this.applyResolved(this.resolved);
  }

  public getResolved(): ResolvedEnvironment {
    return this.resolved;
  }

  public getGrade(): ColorGrade {
    return this.resolved.grade ?? { ...DEFAULT_GRADE };
  }

  /** sky capture for lighting the viewmodel, null on maps without a sky */
  public getEnvironmentTexture(): Texture | null {
    return this.envTarget?.texture ?? null;
  }

  /** the live sun, for lighting that has to match the world (viewmodel) */
  public getSunLight(): DirectionalLight {
    return this.sun;
  }

  public getHemisphereLight(): HemisphereLight {
    return this.hemi;
  }

  /** applies the map's environment (or the default one) and swaps in lightmapped materials */
  public apply(map: LoadedMap | null): void {
    if (this.map && this.map !== map) {
      const { sky, terrain } = this.map;
      for (const texture of [sky, terrain?.lit, terrain?.hue, terrain?.detail]) texture?.dispose();
    }
    if (map !== this.map) {
      // keyed by albedo, so nothing on the new map can reuse the old map's normal maps
      this.normals.clear();
    }
    this.map = map;
    const env = resolveEnvironment(map?.meta.environment);
    this.applyResolved(env, map?.sky ?? null);
    this.applyWorldMaterials();
    this.waterMaterials.length = 0;
    this.shore?.target.dispose();
    this.shore = null;
    if (map) {
      this.shore = renderShoreMap(this.renderer, map.sceneRoot);
      this.applySceneryMaterials(map.sceneRoot, map.terrain ?? null);
      this.sharpenTextures(map.sceneRoot);
    }
    this.water.shallows.value = this.shore?.target.texture ?? null;
    if (this.shore) {
      this.water.shoreRegion.value.copy(this.shore.region);
      this.water.level.value = this.shore.level;
      this.water.bed.value = this.shore.bed;
    }
  }

  public setQuality(preset: QualityPreset): void {
    const previous = this.preset;
    this.preset = preset;
    const octaves = preset.level === 'low' ? 3 : 5;
    if (this.skyMaterial.defines.CLOUD_OCTAVES !== octaves) {
      this.skyMaterial.defines.CLOUD_OCTAVES = octaves;
      this.skyMaterial.needsUpdate = true;
    }
    for (const material of this.waterMaterials) {
      if (material.defines.WATER_DETAIL === preset.waterDetail) continue;
      material.defines.WATER_DETAIL = preset.waterDetail;
      material.needsUpdate = true;
    }
    this.syncShadows();
    if (previous.normalMapSize !== preset.normalMapSize) {
      // drop normal maps built at the old size so they don't sit in gpu memory
      this.normals.clear();
    }
    if (
      previous.detailedMaterials !== preset.detailedMaterials
      || previous.reflections !== preset.reflections
      || previous.normalMapSize !== preset.normalMapSize
    ) {
      this.applyWorldMaterials();
    }
    if (previous.anisotropy !== preset.anisotropy && this.map) {
      this.sharpenTextures(this.map.sceneRoot);
    }
  }

  public update(dt: number, camera: Camera): void {
    this.elapsed += dt;
    if (this.skyMesh.visible) {
      this.skyMesh.position.copy(camera.position);
      this.skyMaterial.uniforms.cloudShift.value = this.elapsed * this.cloudSpeed;
    }
    this.water.time.value = this.elapsed;
    if (this.sun.castShadow) {
      // follow the camera, snapped to shadow texels so edges don't crawl
      const size = this.sun.shadow.mapSize.x;
      const texel = (SHADOW_EXTENT_M * 2) / size;
      const center = this.tmp.copy(camera.position);
      center.x = Math.round(center.x / texel) * texel;
      center.y = Math.round(center.y / texel) * texel;
      center.z = Math.round(center.z / texel) * texel;
      this.sun.target.position.copy(center);
      this.sun.position.copy(center).addScaledVector(this.resolved.sunDirection, 120);
      this.sun.target.updateMatrixWorld();
    }
  }

  public dispose(): void {
    this.scene.remove(this.hemi, this.sun, this.sun.target, this.fill, this.skyMesh);
    this.skyMesh.geometry.dispose();
    this.skyMaterial.dispose();
    (this.envSky.material as Material).dispose();
    this.envTarget?.dispose();
    this.envTarget = null;
    this.shore?.target.dispose();
    this.shore = null;
    this.water.ripples.value?.dispose();
    this.normals.dispose();
  }

  private applyResolved(env: ResolvedEnvironment, panorama: Texture | null = null): void {
    this.resolved = env;
    const grade = env.grade;
    this.sun.color.copy(env.sunColor);
    this.sun.intensity = env.sunIntensity;
    this.sun.position.copy(env.sunDirection).multiplyScalar(200);
    this.sun.target.position.set(0, 0, 0);
    this.fill.intensity = env.fillIntensity;
    this.fill.visible = env.fillIntensity > 0;
    this.panorama.panorama.value = null;
    this.envTarget?.dispose();
    this.envTarget = null;
    this.scene.environment = null;

    const sky = env.sky;
    // the fog blends in linear light, so give it the value that grades back to the authored colour
    const fogLinear = sky ? inverseGrade(env.fogColor, grade) : env.fogColor.clone();
    this.scene.fog = new Fog(fogLinear, env.fogNear, env.fogFar);
    this.hemi.color.copy(env.hemiSky);
    this.hemi.groundColor.copy(env.hemiGround);
    this.hemi.intensity = env.hemiIntensity;
    this.hemi.visible = true;
    if (!sky) {
      this.skyMesh.visible = false;
      this.scene.background = env.background.clone();
      this.syncShadows();
      return;
    }
    this.scene.background = fogLinear.clone();
    const sunLinear = inverseGrade(env.sunColor, grade);
    const values = {
      zenith: hdr(sky.zenith, grade),
      horizon: hdr(sky.horizon, grade),
      ground: hdr(sky.ground, grade),
      sunGlowColor: new Vector3(sunLinear.r, sunLinear.g, sunLinear.b),
      sunDisc: new Vector3(sunLinear.r, sunLinear.g, sunLinear.b).multiplyScalar(36),
      cloudColor: hdr(sky.clouds.color, grade),
      cloudShadow: hdr(sky.clouds.shadow, grade),
    };
    const size = (sky.sunSizeDeg * Math.PI) / 180;
    for (const material of [this.skyMaterial, this.envSky.material as ShaderMaterial]) {
      const u = material.uniforms;
      (u.zenith.value as Vector3).copy(values.zenith);
      (u.horizon.value as Vector3).copy(values.horizon);
      (u.ground.value as Vector3).copy(values.ground);
      (u.sunGlowColor.value as Vector3).copy(values.sunGlowColor);
      (u.sunDisc.value as Vector3).copy(values.sunDisc);
      (u.sunDir.value as Vector3).copy(env.sunDirection);
      (u.cloudColor.value as Vector3).copy(values.cloudColor);
      (u.cloudShadow.value as Vector3).copy(values.cloudShadow);
      u.exponent.value = sky.exponent;
      u.sunOuter.value = Math.cos(size * 1.25);
      u.sunInner.value = Math.cos(size * 0.75);
      u.sunGlow.value = sky.sunGlow;
      u.sunHaze.value = sky.sunHaze;
      u.cloudCoverage.value = sky.clouds.coverage;
      u.cloudScale.value = sky.clouds.scale;
      u.cloudHeight.value = sky.clouds.height;
    }
    this.cloudSpeed = sky.clouds.speed;
    this.skyMesh.visible = true;
    this.setPanorama(sky, panorama);
    const haze = env.haze ?? { sunColor: new Color(0, 0, 0), mist: null };
    this.haze.set(fogLinear, env.sunDirection, env.fogNear, env.fogFar, haze);
    this.water.sunColor.value.copy(env.sunColor).multiplyScalar(env.sunIntensity);
    this.water.sunDir.value.copy(env.sunDirection);
    this.water.skyLight.value.setRGB(...this.panorama.panoramaGain.value.toArray());
    this.captureEnvironment(env);
    this.syncShadows();
  }

  private setPanorama(sky: ResolvedSky, texture: Texture | null): void {
    const u = this.panorama;
    const { intensity, tint } = sky.panorama ?? { intensity: 1, tint: new Color(1, 1, 1) };
    u.panorama.value = texture;
    u.panoramaGain.value.set(tint.r, tint.g, tint.b).multiplyScalar(intensity);
    u.panoramaTurn.value = Math.atan2(this.resolved.sunDirection.z, this.resolved.sunDirection.x);
    for (const material of [this.skyMaterial, this.envSky.material as ShaderMaterial]) {
      if (('PANORAMA' in material.defines) === (texture !== null)) continue;
      if (texture) material.defines.PANORAMA = '';
      else delete material.defines.PANORAMA;
      material.needsUpdate = true;
    }
  }

  /** prefiltered sky for ibl: players and world reflections, and the viewmodel through GameApp */
  private captureEnvironment(env: ResolvedEnvironment): void {
    const envMaterial = this.envSky.material as ShaderMaterial;
    // the real sun is a light, a disc in the capture would double its highlight
    envMaterial.uniforms.showSun.value = 0;
    envMaterial.uniforms.cloudShift.value = 0;
    const pmrem = new PMREMGenerator(this.renderer);
    const previous = this.renderer.getRenderTarget();
    this.envTarget = pmrem.fromScene(this.envScene, 0, 0.1, 200);
    this.renderer.setRenderTarget(previous);
    pmrem.dispose();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = env.envIntensity;
    // the capture lights dynamic objects from the sky, the hemisphere would count it twice
    this.hemi.visible = false;
  }

  private syncShadows(): void {
    const size = this.preset.shadowMapSize;
    const enabled = size > 0 && this.resolved.sky !== null;
    this.renderer.shadowMap.enabled = enabled || this.renderer.shadowMap.enabled;
    if (enabled) {
      if (this.sun.shadow.mapSize.x !== size) {
        this.sun.shadow.mapSize.set(size, size);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
      const cam = this.sun.shadow.camera;
      cam.left = -SHADOW_EXTENT_M;
      cam.right = SHADOW_EXTENT_M;
      cam.top = SHADOW_EXTENT_M;
      cam.bottom = -SHADOW_EXTENT_M;
      cam.near = 1;
      cam.far = 260;
      cam.updateProjectionMatrix();
      this.sun.shadow.radius = 2;
    }
    if (this.sun.castShadow !== enabled) {
      this.sun.castShadow = enabled;
      this.renderer.shadowMap.enabled = enabled;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private applyWorldMaterials(): void {
    const map = this.map;
    const env = this.resolved;
    if (!map) return;
    const textures = map.lightmaps ?? [];
    map.sceneRoot.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      // the world only receives live shadows, its own come from the bake
      child.receiveShadow = true;
      child.castShadow = false;
    });
    if (env.lightmaps.length === 0 || textures.length === 0) return;
    applyLightmaps(map.sceneRoot, env, textures, {
      preset: this.preset,
      normals: this.normals,
      haze: this.haze,
      weather: map.weather,
    });
  }

  /** water and distant scenery: no lightmap, one swap for every preset */
  private applySceneryMaterials(root: Object3D, terrain: TerrainTextures | null): void {
    const built = new Map<Material, Material>();
    root.traverse((child) => {
      if (!(child instanceof Mesh) || !(child.material instanceof MeshStandardMaterial)) return;
      const source = child.material;
      if (source.name === 'water_fall') smoothNormals(child.geometry);
      const scenery = built.get(source)
        ?? this.buildWater(source.name)
        ?? (source.name.startsWith('vista') ? buildVistaMaterial(source, this.haze) : null)
        ?? (source.name === 'terrain' && terrain ? buildTerrainMaterial(source, terrain, this.haze) : null);
      if (!scenery) return;
      built.set(source, scenery);
      child.material = scenery;
      child.receiveShadow = false;
      source.dispose();
    });
  }

  private buildWater(name: string): ShaderMaterial | null {
    const material = buildWaterMaterial(name, this.water, this.panorama, this.haze, this.preset.waterDetail);
    if (material && 'WATER_DETAIL' in material.defines) this.waterMaterials.push(material);
    return material;
  }

  private sharpenTextures(root: Object3D): void {
    const anisotropy = Math.min(this.preset.anisotropy, this.renderer.capabilities.getMaxAnisotropy());
    root.traverse((child) => {
      if (!(child instanceof Mesh)) {
        return;
      }
      for (const material of materialList(child.material)) {
        const { map, normalMap, roughnessMap } = material as MeshStandardMaterial;
        for (const texture of [map, normalMap, roughnessMap]) {
          // generated normal maps are render targets, they set their own filtering
          if (!texture || texture.isRenderTargetTexture || texture.anisotropy === anisotropy) continue;
          texture.anisotropy = anisotropy;
          texture.needsUpdate = true;
        }
      }
    });
  }
}

function materialList(material: Material | Material[]): Material[] {
  return Array.isArray(material) ? material : [material];
}

const TRI = new Triangle();
const FACE = new Vector3();
const VERTEX_NORMAL = new Vector3();

/** true when every vertex normal is on the side its triangles face */
function normalsFollowWinding(geometry: BufferGeometry): boolean {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const index = geometry.getIndex();
  if (!normal) return false;
  const count = index ? index.count : position.count;
  for (let i = 0; i < count; i += 3) {
    const [ia, ib, ic] = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
    TRI.setFromAttributeAndIndices(position, ia, ib, ic);
    TRI.getNormal(FACE);
    for (const vertex of [ia, ib, ic]) {
      if (VERTEX_NORMAL.fromBufferAttribute(normal, vertex).dot(FACE) < 0) return false;
    }
  }
  return true;
}

/**
 * cycles baked against the winding, so live lighting has to use it too. some faces of
 * the older maps (the big floor slabs) carry normals that point the other way, and
 * faceted meshes ship without any: both get theirs from the triangles. smooth terrain
 * keeps its own, they don't crease where the lightmap has a seam. never compute into the
 * attribute of the file: it has 8 bits, small triangles round to no normal at all.
 */
export function alignNormals(mesh: Mesh): void {
  if (!normalsFollowWinding(mesh.geometry)) {
    mesh.geometry.deleteAttribute('normal');
    mesh.geometry.computeVertexNormals();
  }
}

export interface LightmapBuildOptions {
  preset: QualityPreset;
  normals: NormalFromAlbedo | null;
  haze?: AerialHaze;
  /** wear over each lightmap's uvs, same order as the lightmaps */
  weather?: readonly (Texture | null)[];
}

/**
 * gives every mesh with a `uv1` attribute its lightmapped material. v2 'full'
 * bakes become MeshBasicMaterial(map, color, lightMap); 'indirect' bakes get a
 * lit material with the sun masked by the bake (see render/worldMaterials), also
 * for the meshes that carry that bake in vertex colors or per instance. the gltf material is kept
 * in userData so a preset change can rebuild from it. shared materials are
 * converted once. returns how many meshes got baked light.
 */
export function applyLightmaps(
  root: Object3D,
  env: ResolvedEnvironment,
  textures: readonly (Texture | null)[],
  options?: LightmapBuildOptions,
): number {
  const converted = new Map<string, Material>();
  let count = 0;
  const indirect = env.lightmapMode === 'indirect' && options !== undefined;
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const instanced = child.geometry.getAttribute('wsLight') !== undefined;
    // small trims carry the same light in color_0 instead of the atlas
    const perVertex = !instanced && !child.geometry.getAttribute('uv1');
    if (instanced && !indirect) return;
    if (perVertex && !(indirect && child.geometry.getAttribute('color'))) return;
    const index = lightmapIndexForMesh(child.name, env.lightmaps);
    const texture = index >= 0 ? textures[index] : null;
    if (!texture) {
      return;
    }
    const sources: Material[] = child.userData.sourceMaterials
      ?? (Array.isArray(child.material) ? child.material : [child.material]);
    child.userData.sourceMaterials = sources;
    const swap = (material: Material): Material => {
      if (!(material instanceof MeshStandardMaterial)) {
        return material;
      }
      const key = `${material.uuid}:${instanced ? 'instance' : perVertex ? 'vertex' : index}`;
      let built = converted.get(key);
      if (!built) {
        built = indirect
          ? buildBakedMaterial(material, {
              preset: options.preset,
              lightMap: perVertex || instanced ? null : texture,
              instanced,
              weather: options.weather?.[index],
              lightMapIntensity: env.lightMapIntensity * env.indirectIntensity,
              indirectTint: env.indirectTint,
              normals: options.normals,
              skyRef: 0.9,
              haze: env.haze ? options.haze : undefined,
            })
          : buildFullBakeMaterial(material, texture, env.lightMapIntensity);
        converted.set(key, built);
      }
      return built;
    };
    const previous = child.material;
    const next = sources.length === 1 && !Array.isArray(child.material) ? swap(sources[0]) : sources.map(swap);
    child.material = next;
    for (const old of materialList(previous)) {
      if (!sources.includes(old) && !materialList(next).includes(old)) {
        old.dispose();
      }
    }
    count += 1;
  });
  return count;
}

/** `vista*` backdrops hold their finished light in the emissive map, only haze is added */
function buildVistaMaterial(source: MeshStandardMaterial, haze: AerialHaze): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    name: source.name,
    map: source.emissiveMap,
    color: source.emissive.clone().multiplyScalar(source.emissiveIntensity),
    side: source.side,
  });
  material.onBeforeCompile = (shader) => haze.patch(shader);
  material.customProgramCacheKey = () => 'ws-vista-haze';
  return material;
}

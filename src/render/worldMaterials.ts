import {
  Color,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  ShaderChunk,
  type Material,
  type Texture,
} from 'three';
import type { AerialHaze } from './aerialHaze';
import type { NormalFromAlbedo } from './NormalFromAlbedo';
import type { QualityPreset } from './quality';

/** what a surface is made of, drives decals, impact particles and normal strength */
export type SurfaceKind = 'metal' | 'concrete' | 'stone' | 'sand' | 'wood' | 'glass' | 'emissive' | 'generic';

export interface SurfaceProfile {
  kind: SurfaceKind;
  /** strength of the normal map generated from the albedo, 0 = none */
  normal: number;
}

const PROFILES: Array<[RegExp, SurfaceProfile]> = [
  [/glow|lava|lamp|emissive/, { kind: 'emissive', normal: 0 }],
  [/glass|window|crystal/, { kind: 'glass', normal: 0 }],
  [/meadow|foliage|cypress|spruce/, { kind: 'sand', normal: 0 }],
  [/cliff|rock|basalt|stone|ruin|brick|travertine|slate|terracotta|alpine|quarry|clock|plaster/, { kind: 'stone', normal: 2.2 }],
  [/^tile_/, { kind: 'stone', normal: 0 }],
  [/^banner_/, { kind: 'generic', normal: 0 }],
  [/steel|iron|brass|metal|frame|cont_|container|rail|pipe|yellow/, { kind: 'metal', normal: 0.9 }],
  [/crate|wood|plank|timber|shutter/, { kind: 'wood', normal: 1.6 }],
  [/sand|dirt|dust|ground|gravel/, { kind: 'sand', normal: 1.4 }],
  [/concrete|tower|hazard|floor|wall|ramp|paint/, { kind: 'concrete', normal: 1.1 }],
];

export function surfaceProfile(materialName: string | undefined | null): SurfaceProfile {
  const name = (materialName ?? '').toLowerCase();
  for (const [pattern, profile] of PROFILES) {
    if (pattern.test(name)) {
      // flat painted stripes and prism ramps read better nearly flat
      if (/hazard|ramp|paint|yellow/.test(name)) return { ...profile, normal: 0.35 };
      return profile;
    }
  }
  return { kind: 'generic', normal: 0.8 };
}

/**
 * baked light: the sun's visibility in alpha multiplies every directional light
 * (only the sun on sky maps), so the live sun keeps the baked soft shadows but
 * gets normal maps, specular and player shadows. small trims carry the same four
 * channels per vertex, rgb as a square root (tools/blender/maps/maplib.py).
 */
const SUN_MASKED_LIGHTS_BEGIN = ShaderChunk.lights_fragment_begin
  .replace(
    'IncidentLight directLight;',
    `IncidentLight directLight;
#ifdef WS_VERTEX_LIGHT
	vec4 wsBakedLight = vec4( vColor.rgb * vColor.rgb, vColor.a );
#else
	vec4 wsBakedLight = texture2D( lightMap, vLightMapUv );
#endif`,
  )
  .replace(
    'getDirectionalLightInfo( directionalLight, directLight );',
    `getDirectionalLightInfo( directionalLight, directLight );
		directLight.color *= wsBakedLight.a;`,
  );

const BAKED_DIFFUSE = /* glsl */ `
#if defined( RE_IndirectDiffuse )
	vec3 wsBakedIrradiance = wsBakedLight.rgb * wsIndirectGain;
	irradiance += wsBakedIrradiance;
#endif
`;

/**
 * baked indirect light replaces the sky's diffuse ibl, and sky reflections are
 * occluded wherever the bake saw less sky than an open surface would
 */
const BAKED_LIGHTS_MAPS = /* glsl */ `
${BAKED_DIFFUSE}
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
	#if defined( ENVMAP_TYPE_CUBE_UV )
		float wsOpenSky = dot( getIBLIrradiance( geometryNormal ), vec3( 0.2126, 0.7152, 0.0722 ) );
		float wsBaked = dot( wsBakedIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) );
		radiance *= clamp( wsBaked / max( wsOpenSky * wsSkyRef, 1e-4 ), 0.0, 1.0 );
	#endif
#endif
`;

export function sunMaskAvailable(): boolean {
  return SUN_MASKED_LIGHTS_BEGIN !== ShaderChunk.lights_fragment_begin;
}

export interface WorldMaterialOptions {
  preset: QualityPreset;
  /** null for parts that carry their baked light in color_0 */
  lightMap: Texture | null;
  /** pi * encode scale * the map's indirect multiplier */
  lightMapIntensity: number;
  /** linear gains on the baked indirect light (white = none) */
  indirectTint?: Color;
  normals: NormalFromAlbedo | null;
  /** how much baked light counts as open sky for reflection occlusion */
  skyRef: number;
  /** replaces the flat fog on maps that ask for it */
  haze?: AerialHaze;
}

/**
 * material for a baked world mesh: indirect light in rgb and sun visibility in
 * alpha, from the lightmap or per vertex. low gets a lambert surface, medium and high
 * a standard surface with a normal map and occluded sky reflections.
 */
export function buildBakedMaterial(source: MeshStandardMaterial, options: WorldMaterialOptions): Material {
  const profile = surfaceProfile(source.name);
  const gain = (options.indirectTint ?? new Color(1, 1, 1)).clone().multiplyScalar(options.lightMapIntensity);
  const common = {
    name: source.name,
    map: source.map,
    color: source.color.clone(),
    lightMap: options.lightMap,
    side: source.side,
    transparent: source.transparent,
    opacity: source.opacity,
    alphaTest: source.alphaTest,
    vertexColors: !options.lightMap || source.vertexColors,
    fog: true,
  };
  const variant = `${options.lightMap ? '' : '-vertex'}${options.haze ? '-haze' : ''}`;
  const patchBaked = (shader: Parameters<Material['onBeforeCompile']>[0]): void => {
    shader.uniforms.wsIndirectGain = { value: gain };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${options.lightMap ? '' : '#define WS_VERTEX_LIGHT\n'}uniform vec3 wsIndirectGain;`)
      .replace('#include <lights_fragment_begin>', SUN_MASKED_LIGHTS_BEGIN);
    // color_0 is baked light on these parts, not paint
    if (!options.lightMap) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '');
    options.haze?.patch(shader);
  };
  if (!options.preset.detailedMaterials) {
    const lambert = new MeshLambertMaterial(common);
    lambert.onBeforeCompile = (shader) => {
      patchBaked(shader);
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', BAKED_DIFFUSE);
    };
    lambert.customProgramCacheKey = () => `ws-baked-lambert${variant}`;
    lambert.userData.surface = profile.kind;
    return lambert;
  }
  // maps built from scanned stone ship their own relief, the older ones get it from the albedo
  const generated = !source.normalMap && options.normals && source.map && profile.normal > 0
    ? options.normals.get(source.map, profile.normal, options.preset.normalMapSize)
    : null;
  const standard = new MeshStandardMaterial({
    ...common,
    roughness: source.roughness,
    metalness: source.metalness,
    normalMap: source.normalMap ?? generated,
    normalScale: source.normalScale,
    roughnessMap: source.roughnessMap,
    envMapIntensity: options.preset.reflections ? 1 : 0,
  });
  const skyRef = options.skyRef;
  standard.onBeforeCompile = (shader) => {
    shader.uniforms.wsSkyRef = { value: skyRef };
    patchBaked(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float wsSkyRef;')
      .replace('#include <lights_fragment_maps>', BAKED_LIGHTS_MAPS);
  };
  standard.customProgramCacheKey = () => `ws-baked-standard${variant}`;
  standard.userData.surface = profile.kind;
  return standard;
}

/** v2 bakes hold every light: albedo x lightmap, no live lighting at all */
export function buildFullBakeMaterial(source: MeshStandardMaterial, lightMap: Texture, lightMapIntensity: number): MeshBasicMaterial {
  const basic = new MeshBasicMaterial({
    name: source.name,
    map: source.map,
    color: source.color.clone(),
    lightMap,
    lightMapIntensity,
    side: source.side,
    transparent: source.transparent,
    opacity: source.opacity,
    alphaTest: source.alphaTest,
    vertexColors: source.vertexColors,
    fog: true,
  });
  basic.userData.surface = surfaceProfile(source.name).kind;
  return basic;
}

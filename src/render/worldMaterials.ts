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
  [/^leaf_/, { kind: 'sand', normal: 0 }],
  [/^prop_.*(boulder|cliff|rock|rubble|stone|statue|bust|pot|vase|planter)/, { kind: 'stone', normal: 0 }],
  [/^prop_.*(gate|lantern)/, { kind: 'metal', normal: 0 }],
  [/^prop_/, { kind: 'wood', normal: 0 }],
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
 * channels per vertex, rgb as a square root (tools/blender/maps/maplib.py), and
 * instanced props carry them per instance.
 */
const SUN_MASKED_LIGHTS_BEGIN = ShaderChunk.lights_fragment_begin
  .replace(
    'IncidentLight directLight;',
    `IncidentLight directLight;
#if defined( WS_VERTEX_LIGHT )
	vec4 wsBakedLight = vec4( vColor.rgb * vColor.rgb, vColor.a );
#elif defined( WS_INSTANCE_LIGHT )
	vec4 wsBakedLight = vec4( vWsLight.rgb * vWsLight.rgb, vWsLight.a );
#else
	vec4 wsBakedLight = texture2D( lightMap, vLightMapUv );
#endif
	vec3 wsThroughLeaf = vec3( 0.0 );`,
  )
  .replace(
    'getDirectionalLightInfo( directionalLight, directLight );',
    `getDirectionalLightInfo( directionalLight, directLight );
		directLight.color *= wsBakedLight.a;
		wsThroughLeaf += directLight.color;`,
  );

const BAKED_DIFFUSE = /* glsl */ `
#if defined( RE_IndirectDiffuse )
	vec3 wsBakedIrradiance = wsBakedLight.rgb * wsIndirectGain;
	#ifdef WS_LEAF
		// it was measured in the open, but half of what a leaf sees is other leaves
		wsBakedIrradiance *= 0.6;
		irradiance += wsThroughLeaf * 0.3;
	#endif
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

/** a leaf card is lit the same from both sides, or a crown turns into dark and bright confetti */
const LEAF_NORMAL_BEGIN = ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0');

/** mips average the gaps between leaves away, this keeps far crowns as full as near ones */
const LEAF_ALPHA_TEST = /* glsl */ `
#if defined( USE_ALPHATEST ) && defined( USE_MAP )
	vec2 wsLeafTexel = vMapUv * vec2( textureSize( map, 0 ) );
	float wsLeafMip = 0.5 * log2( max( dot( dFdx( wsLeafTexel ), dFdx( wsLeafTexel ) ), dot( dFdy( wsLeafTexel ), dFdy( wsLeafTexel ) ) ) );
	diffuseColor.a *= 1.0 + max( 0.0, wsLeafMip ) * 0.25;
#endif
#include <alphatest_fragment>
`;

export interface WorldMaterialOptions {
  preset: QualityPreset;
  /** null for parts that carry their baked light in color_0 or per instance */
  lightMap: Texture | null;
  /** the baked light is the instance attribute `wsLight` */
  instanced?: boolean;
  /** dirt and wear over the lightmap's uvs, multiplies the albedo */
  weather?: Texture | null;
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
 * alpha, from the lightmap or per vertex. low and all leaves get a lambert surface, medium
 * and high a standard surface with a normal map and occluded sky reflections.
 */
export function buildBakedMaterial(source: MeshStandardMaterial, options: WorldMaterialOptions): Material {
  const profile = surfaceProfile(source.name);
  const { instanced = false } = options;
  const perVertex = !options.lightMap && !instanced;
  const weather = options.lightMap ? options.weather ?? null : null;
  const leaf = source.name.startsWith('leaf_');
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
    vertexColors: perVertex || source.vertexColors,
    fog: true,
  };
  const defines = [perVertex && 'WS_VERTEX_LIGHT', instanced && 'WS_INSTANCE_LIGHT', weather && 'WS_WEATHER', leaf && 'WS_LEAF']
    .filter((name) => typeof name === 'string');
  const variant = [...defines, options.haze ? 'haze' : ''].join('-');
  const patchBaked = (shader: Parameters<Material['onBeforeCompile']>[0]): void => {
    shader.uniforms.wsIndirectGain = { value: gain };
    const head = [...defines.map((name) => `#define ${name}`), 'uniform vec3 wsIndirectGain;'];
    if (weather) {
      shader.uniforms.wsWeather = { value: weather };
      head.push('uniform sampler2D wsWeather;');
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        '#include <map_fragment>\n\tdiffuseColor.rgb *= texture2D( wsWeather, vLightMapUv ).rgb * 2.0;',
      );
    }
    if (instanced) {
      head.push('varying vec4 vWsLight;');
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 wsLight;\nvarying vec4 vWsLight;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvWsLight = wsLight;');
    }
    if (leaf) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <normal_fragment_begin>', LEAF_NORMAL_BEGIN)
        .replace('#include <alphatest_fragment>', LEAF_ALPHA_TEST);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${head.join('\n')}`)
      .replace('#include <lights_fragment_begin>', SUN_MASKED_LIGHTS_BEGIN);
    // color_0 is baked light on these parts, not paint
    if (perVertex) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '');
    options.haze?.patch(shader);
  };
  // a card of leaves seen against the sun would mirror it like a sheet of glass
  if (leaf || !options.preset.detailedMaterials) {
    const lambert = new MeshLambertMaterial(common);
    lambert.onBeforeCompile = (shader) => {
      patchBaked(shader);
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', BAKED_DIFFUSE);
    };
    lambert.customProgramCacheKey = () => `ws-baked-lambert-${variant}`;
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
  standard.customProgramCacheKey = () => `ws-baked-standard-${variant}`;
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

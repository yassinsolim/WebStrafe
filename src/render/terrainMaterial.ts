import { MeshBasicMaterial, type Material, type MeshStandardMaterial, type Texture } from 'three';
import type { AerialHaze } from './aerialHaze';

/** a map's `environment.terrain`, decoded */
export interface TerrainTextures {
  /** brightness of aerial photo times baked light, divided by `scale`: grey */
  lit: Texture;
  /** its colour at full brightness, coarse */
  hue: Texture;
  /** tiling scanned ground, linear and centred on one half: r rock face, g grass, b scree */
  detail: Texture;
  scale: number;
}

const VERTEX = /* glsl */ `
varying vec3 vWsGround;
varying vec3 vWsGroundNormal;
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D wsDetail;
uniform sampler2D wsHue;
uniform float wsLitScale;
varying vec3 vWsGround;
varying vec3 vWsGroundNormal;

float wsRock(vec3 weight, float tile) {
  vec3 p = vWsGround / tile;
  return texture2D(wsDetail, p.zy).r * weight.x
    + texture2D(wsDetail, p.xz).r * weight.y
    + texture2D(wsDetail, p.xy).r * weight.z;
}
`;

/**
 * the photo resolves about a metre, so close up scanned grass, scree and rock carry on
 * from it. what grows where is read from the photo's own colour and the slope.
 */
const DETAIL = /* glsl */ `
{
  // etc1s has 5 bit colours: pale rock flickers pink and green, cliffs in shade turn violet. so the light is grey
  vec3 hue = texture2D(wsHue, vMapUv).rgb;
  vec3 lit = hue * (diffuseColor.g / max(dot(hue, vec3(0.2126, 0.7152, 0.0722)), 1e-3));
  vec3 n = normalize(vWsGroundNormal);
  float green = smoothstep(0.02, 0.12, (lit.g - max(lit.r, lit.b)) / max(lit.g, 1e-3));
  float steep = smoothstep(0.35, 0.6, 1.0 - abs(n.y));
  float snow = smoothstep(0.6, 0.95, min(lit.r, min(lit.g, lit.b)));
  vec3 weight = pow(abs(n), vec3(4.0));
  weight /= weight.x + weight.y + weight.z;
  float away = smoothstep(150.0, 900.0, distance(cameraPosition, vWsGround));
  float rock = wsRock(weight, 41.0) * 0.4 + mix(wsRock(weight, 9.0), wsRock(weight, 170.0), away) * 0.6;
  // the scans are all fine grain, which mipmaps to flat grey: each size covers its own stretch of distance
  float grass = texture2D(wsDetail, vWsGround.xz / 4.7).g * 0.3 + texture2D(wsDetail, vWsGround.zx / 17.0).g * 0.3
    + texture2D(wsDetail, vWsGround.xz / 71.0).g * 0.4;
  float scree = texture2D(wsDetail, vWsGround.xz / 6.0).b * 0.35 + texture2D(wsDetail, vWsGround.zx / 23.0).b * 0.3
    + texture2D(wsDetail, vWsGround.zx / 83.0).b * 0.35;
  float detail = mix(mix(scree, grass, green), rock, steep);
  // seen flat from far away the scan turns into streaks, cliffs face the viewer and keep it
  float contrast = mix(3.6, mix(1.6, 2.0, steep), away) * (1.0 - snow * 0.6);
  diffuseColor.rgb = lit * wsLitScale;
  // the texture has no steps left near black, woods and gullies keep the light of the sky
  diffuseColor.rgb += vec3(0.022, 0.031, 0.033) * exp(-dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * 18.0);
  diffuseColor.rgb *= max(0.15, 1.0 + (detail - 0.5) * contrast);
}
`;

/** ground around a map: finished light in one texture, sharpened up close by tiling scans */
export function buildTerrainMaterial(source: MeshStandardMaterial, textures: TerrainTextures, haze: AerialHaze): Material {
  const material = new MeshBasicMaterial({ name: source.name, map: textures.lit });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wsDetail = { value: textures.detail };
    shader.uniforms.wsHue = { value: textures.hue };
    shader.uniforms.wsLitScale = { value: textures.scale };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
	vWsGround = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
	vWsGroundNormal = mat3( modelMatrix ) * normal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${DETAIL}`);
    haze.patch(shader);
  };
  material.customProgramCacheKey = () => 'ws-terrain';
  material.userData.surface = 'sand';
  return material;
}

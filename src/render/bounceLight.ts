import { ShaderChunk, SphericalHarmonics3, Vector2, Vector3, type WebGLProgramParametersWithUniforms } from 'three';
import type { SH9Sample } from '../world/sh9Probes';

const LUMA = new Vector3(0.2126, 0.7152, 0.0722);
/** reflections never go fully black in a cave, nor brighter than half again the capture */
const REFLECTION_MIN = 0.05;
const REFLECTION_MAX = 1.5;

const local = new SphericalHarmonics3();

/**
 * light for a scene that already has a capture of the world as its environment map,
 * such as the viewmodel. `target` gets what a LightProbe has to add so that capture
 * plus probe is the baked light: negative where a roof hides the sky, positive where
 * a sunlit wall bounces. returns the share of the captured reflections that is left,
 * the environment map's intensity has to be scaled by it.
 */
export function bounceOverCapture(light: SH9Sample, captured: SphericalHarmonics3, intensity: number, target: SphericalHarmonics3): number {
  light.toLightProbe(local);
  const open = captured.coefficients[0].dot(LUMA) * intensity;
  const share = Math.min(REFLECTION_MAX, Math.max(REFLECTION_MIN, local.coefficients[0].dot(LUMA) / Math.max(1e-4, open)));
  for (let i = 0; i < 9; i += 1) {
    target.coefficients[i].copy(local.coefficients[i]).addScaledVector(captured.coefficients[i], -intensity * share);
  }
  return share;
}

/** baked light on one character, shared by the materials it wears */
export class BounceUniforms {
  readonly sh = { value: Array.from({ length: 9 }, () => new Vector3()) };
  /** x share of the sun, y 1 while there is baked light */
  readonly state = { value: new Vector2(1, 0) };

  set(light: SH9Sample | null): void {
    this.state.value.set(light?.sunVisibility ?? 1, light ? 1 : 0);
    if (!light) return;
    light.toLightProbe(local);
    for (let i = 0; i < 9; i += 1) this.sh.value[i].copy(local.coefficients[i]);
  }
}

const SUN_ANCHOR = 'getDirectionalLightInfo( directionalLight, directLight );';

const BOUNCED_LIGHTS_BEGIN = ShaderChunk.lights_fragment_begin.replace(
  SUN_ANCHOR,
  `${SUN_ANCHOR}
		directLight.color *= mix( 1.0, uBounce.x, uBounce.y );`,
);

const BOUNCED_LIGHTS_MAPS = /* glsl */ `
#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse ) && defined( RE_IndirectSpecular )
	if ( uBounce.y > 0.5 ) {
		const vec3 wsLuma = vec3( 0.2126, 0.7152, 0.0722 );
		vec3 wsLocal = max( shGetIrradianceAt( inverseTransformDirection( geometryNormal, viewMatrix ), uBounceSh ), vec3( 0.0 ) );
		#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
			radiance *= clamp( dot( wsLocal, wsLuma ) / max( dot( iblIrradiance, wsLuma ), 1e-4 ), 0.0, ${REFLECTION_MAX.toFixed(1)} );
			iblIrradiance = wsLocal;
		#else
			irradiance = wsLocal;
		#endif
	}
#endif
`;

/** baked light instead of the open sky on a standard material, call from onBeforeCompile */
export function patchBounce(shader: WebGLProgramParametersWithUniforms, uniforms: BounceUniforms): void {
  shader.uniforms.uBounceSh = uniforms.sh;
  shader.uniforms.uBounce = uniforms.state;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uBounceSh[ 9 ];\nuniform vec2 uBounce;')
    .replace('#include <lights_fragment_begin>', BOUNCED_LIGHTS_BEGIN)
    .replace('#include <lights_fragment_maps>', BOUNCED_LIGHTS_MAPS);
}

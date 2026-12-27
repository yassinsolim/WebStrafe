import { Color, ShaderChunk, Vector2, Vector3, type WebGLProgramParametersWithUniforms } from 'three';

/** a map's `environment.haze`, resolved */
export interface HazeSettings {
  /** linear glow the haze takes on towards the sun */
  sunColor: Color;
  /** mist pooling in low ground: full below `low`, gone above `high`, metres */
  mist: { low: number; high: number; density: number } | null;
}

/** needs the uniforms of {@link AerialHaze}; `ray` is world position minus eye */
export const AERIAL_GLSL = /* glsl */ `
uniform vec3 wsHazeColor;
uniform vec3 wsHazeSun;
uniform vec3 wsHazeSunDir;
uniform vec2 wsHazeRange;
uniform vec3 wsHazeMist;

vec3 wsHazeTowards(vec3 dir) {
  float d = max(dot(dir, wsHazeSunDir), 0.0);
  float d2 = d * d;
  float d8 = d2 * d2 * d2 * d2;
  return wsHazeColor + wsHazeSun * (0.25 * d2 * d + 0.75 * d8);
}

vec3 wsAerial(vec3 color, vec3 ray) {
  float dist = length(ray);
  float clear = exp(-max(dist - wsHazeRange.x, 0.0) * wsHazeRange.y);
  float low = clamp((wsHazeMist.y - (cameraPosition.y + ray.y)) * wsHazeMist.x, 0.0, 1.0);
  clear *= 1.0 - low * wsHazeMist.z * (1.0 - exp(-dist * 0.0035));
  return mix(wsHazeTowards(ray / max(dist, 1e-3)), color, clear);
}
`;

const FOG_VERTEX = ShaderChunk.fog_vertex.replace(
  'vFogDepth = - mvPosition.z;',
  `vFogDepth = - mvPosition.z;
	vec4 wsFogWorld = vec4( transformed, 1.0 );
	#ifdef USE_INSTANCING
		wsFogWorld = instanceMatrix * wsFogWorld;
	#endif
	vWsRay = ( modelMatrix * wsFogWorld ).xyz - cameraPosition;`,
);

/**
 * distance haze for the world materials: thickens exponentially, glows towards
 * the sun and can pool in valleys, where three's fog is one flat colour. the
 * uniforms are shared, so a map change only writes values.
 */
export class AerialHaze {
  readonly uniforms = {
    wsHazeColor: { value: new Color() },
    wsHazeSun: { value: new Color() },
    wsHazeSunDir: { value: new Vector3(0, 1, 0) },
    wsHazeRange: { value: new Vector2(0, 0) },
    wsHazeMist: { value: new Vector3(0, 0, 0) },
  };

  /** `far` is where about nine tenths of an object is gone */
  set(color: Color, sunDirection: Vector3, near: number, far: number, settings: HazeSettings): void {
    const u = this.uniforms;
    u.wsHazeColor.value.copy(color);
    u.wsHazeSun.value.copy(settings.sunColor);
    u.wsHazeSunDir.value.copy(sunDirection);
    u.wsHazeRange.value.set(near, 2.3 / Math.max(1, far - near));
    const mist = settings.mist;
    if (mist) u.wsHazeMist.value.set(1 / Math.max(0.1, mist.high - mist.low), mist.high, mist.density);
    else u.wsHazeMist.value.set(0, 0, 0);
  }

  /** swaps the fog of a built-in material for the haze, call from onBeforeCompile */
  patch(shader: WebGLProgramParametersWithUniforms): void {
    Object.assign(shader.uniforms, this.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\n#ifdef USE_FOG\nvarying vec3 vWsRay;\n#endif')
      .replace('#include <fog_vertex>', FOG_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n#ifdef USE_FOG\nvarying vec3 vWsRay;\n${AERIAL_GLSL}\n#endif`)
      .replace('#include <fog_fragment>', '#ifdef USE_FOG\n\tgl_FragColor.rgb = wsAerial( gl_FragColor.rgb, vWsRay );\n#endif');
  }
}

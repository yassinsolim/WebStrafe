import {
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  UnsignedIntType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Data3DTexture,
  type Camera,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { Bloom, type SunShafts } from './Bloom';
import { createLookLut, DEFAULT_GRADE, GRADE_GLSL, whiteBalanceGains, type ColorGrade } from './grade';
import { QUALITY_PRESETS, type QualityPreset } from './quality';
import { Ssao } from './Ssao';

type Drawable = Object3D & { material: Material | Material[] };

function isDrawable(node: Object3D): node is Drawable {
  return 'material' in node && node.material !== undefined;
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tAo;
uniform sampler2D tDepth;
uniform float aoOverlay;
uniform float bloomStrength;
uniform float vignette;
uniform vec2 resolution;
uniform float fxaa;
varying vec2 vUv;
${GRADE_GLSL}

vec3 lit(vec2 uv) {
  vec3 c = texture2D(tScene, uv).rgb;
#ifdef USE_AO
  // after the viewmodel pass the depth buffer only holds the gun and arms
  // (it was cleared to far), so anything nearer than far keeps its own light
  float isOverlay = aoOverlay > 0.5 && texture2D(tDepth, uv).x < 0.99999 ? 1.0 : 0.0;
  // ao belongs to sky light, a face in full sun hardly loses any
  float open = smoothstep(0.6, 2.5, dot(c, vec3(0.2126, 0.7152, 0.0722))) * 0.6;
  c *= mix(texture2D(tAo, uv).r, 1.0, max(isOverlay, open));
#endif
#ifdef USE_BLOOM
  // the chain sums every mip, strength already folds in 1 / mip count
  c += texture2D(tBloom, uv).rgb * bloomStrength;
#endif
  return c;
}

// fxaa works on light squeezed into 0..1, so an edge against the sun still
// blends and the grade only runs once per pixel instead of once per tap
vec3 squeezed(vec2 uv) {
  vec3 c = lit(uv) * gradeExposure;
  return c / (1.0 + c);
}

float luma(vec3 c) {
  return sqrt(dot(c, vec3(0.299, 0.587, 0.114)));
}

// fxaa 2 style edge blend, only on the presets without msaa
vec3 antialiased(vec2 uv) {
  vec2 px = 1.0 / resolution;
  vec3 rgbM = squeezed(uv);
  float lM = luma(rgbM);
  float lNW = luma(squeezed(uv + vec2(-1.0, -1.0) * px));
  float lNE = luma(squeezed(uv + vec2(1.0, -1.0) * px));
  float lSW = luma(squeezed(uv + vec2(-1.0, 1.0) * px));
  float lSE = luma(squeezed(uv + vec2(1.0, 1.0) * px));
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin >= max(0.0312, lMax * 0.125)) {
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
    float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
    float rcpMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
    dir = clamp(dir * rcpMin, vec2(-8.0), vec2(8.0)) * px;
    vec3 a = 0.5 * (squeezed(uv + dir * (1.0 / 3.0 - 0.5)) + squeezed(uv + dir * (2.0 / 3.0 - 0.5)));
    vec3 b = a * 0.5 + 0.25 * (squeezed(uv - dir * 0.5) + squeezed(uv + dir * 0.5));
    float lB = luma(b);
    rgbM = (lB < lMin || lB > lMax) ? a : b;
  }
  return rgbM / (max(vec3(1e-4), 1.0 - rgbM) * gradeExposure);
}

vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec3 color = gradeColor(fxaa > 0.5 ? antialiased(vUv) : lit(vUv));
  vec2 v = vUv - 0.5;
  color *= 1.0 - vignette * smoothstep(0.18, 0.9, dot(v, v) * 2.2);
  color = applyLook(toSrgb(clamp(color, 0.0, 1.0)));
  // blue-ish noise dither so dark gradients (sky, fog) don't band
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color += (n - 0.5) / 255.0;
  gl_FragColor = vec4(color, 1.0);
}
`;

export interface PipelineStats {
  msaa: number;
  bloom: boolean;
  ao: boolean;
  fxaa: boolean;
  width: number;
  height: number;
}

/**
 * three clones userData through json, which encodes every material and texture
 * the knife finishes keep in it; the copies here only compile shaders.
 */
function withoutUserData<T>(owners: (Object3D | Material)[], copy: () => T): T {
  const kept = owners.map((owner) => owner.userData);
  for (const owner of owners) owner.userData = {};
  try {
    return copy();
  } finally {
    owners.forEach((owner, i) => {
      owner.userData = kept[i];
    });
  }
}

/** a copy to compile with. it shares the uniforms, three would clone every texture in them */
function compileCopy(source: Material): Material {
  const uniforms = source instanceof ShaderMaterial ? source.uniforms : null;
  if (uniforms) (source as ShaderMaterial).uniforms = {};
  try {
    const copy = withoutUserData([source], () => source.clone());
    if (uniforms) (copy as ShaderMaterial).uniforms = uniforms;
    copy.onBeforeCompile = source.onBeforeCompile;
    copy.customProgramCacheKey = source.customProgramCacheKey.bind(source);
    return copy;
  } finally {
    if (uniforms) (source as ShaderMaterial).uniforms = uniforms;
  }
}

/**
 * the sun's place on screen for its light shafts. they fade out while the sun
 * moves past the edge, so rays don't pop, and are gone when it is behind.
 */
export function sunShaftsOnScreen(direction: Vector3, camera: PerspectiveCamera, strength: number, out: SunShafts): SunShafts {
  const p = projected.copy(direction).transformDirection(camera.matrixWorldInverse);
  const facing = -p.z;
  out.strength = 0;
  if (facing <= 0.05) return out;
  p.applyMatrix4(camera.projectionMatrix);
  out.x = p.x * 0.5 + 0.5;
  out.y = p.y * 0.5 + 0.5;
  const outside = Math.max(Math.abs(p.x), Math.abs(p.y)) - 1;
  out.strength = strength * Math.min(1, Math.max(0, 1 - outside / 0.4));
  return out;
}
const projected = new Vector3();

/**
 * hdr frame: world into a half float target (msaa on medium and high), ssao
 * multiplied into the world only, then the viewmodel on top after a depth
 * clear, bloom, and one composite pass that grades, tone maps, vignettes,
 * antialiases (low preset) and dithers straight to the canvas.
 */
export class RenderPipeline {
  private sceneTarget: WebGLRenderTarget | null = null;
  private readonly bloom = new Bloom();
  private readonly ssao = new Ssao();
  private readonly composite: ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private look: Data3DTexture | null = null;
  private readonly warmedMaterials = new Set<Material>();
  private warmupGeneration = 0;
  private preset: QualityPreset = QUALITY_PRESETS.high;
  private grade: ColorGrade = { ...DEFAULT_GRADE };
  private width = 1;
  private height = 1;
  private readonly wb = new Vector3();
  private readonly sunDirection = new Vector3(0, 1, 0);
  private readonly shafts: SunShafts = { x: 0, y: 0, strength: 0 };

  constructor(private readonly renderer: WebGLRenderer) {
    this.composite = new ShaderMaterial({
      name: 'FrameComposite',
      vertexShader: VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        tAo: { value: null },
        tDepth: { value: null },
        aoOverlay: { value: 0 },
        bloomStrength: { value: 0 },
        vignette: { value: 0 },
        resolution: { value: new Vector2(1, 1) },
        fxaa: { value: 0 },
        gradeExposure: { value: 1 },
        gradeWhiteBalance: { value: new Vector3(1, 1, 1) },
        gradeContrast: { value: 1 },
        gradeSaturation: { value: 1 },
        gradeLook: { value: 0 },
        tLook: { value: null },
      },
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.composite);
  }

  getPreset(): QualityPreset {
    return this.preset;
  }

  getGrade(): ColorGrade {
    return this.grade;
  }

  /**
   * compiles every material in the scene for the hdr target render() draws into.
   * three polls the materials until their programs are ready and throws in a timer
   * when one is disposed meanwhile, so it only ever sees copies owned here. they
   * stay until clearWarmup(), which keeps the programs alive between uses.
   * `extras` are in the scene for the compile only: things that show up during play.
   */
  async warmUp(scene: Scene, camera: Camera, extras: readonly Object3D[] = []): Promise<void> {
    const generation = this.warmupGeneration;
    const copies = new Map<Material, Material>();
    snapshot.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const copy = (source: Material): Material => {
        let material = copies.get(source);
        if (!material) {
          material = compileCopy(source);
          copies.set(source, material);
        }
        return material;
      };
      node.material = Array.isArray(node.material) ? node.material.map(copy) : copy(node.material);
    });
    const copy = (source: Material): Material => {
      let material = copies.get(source);
      if (!material) {
        material = withoutUserData([source], () => source.clone());
        material.onBeforeCompile = source.onBeforeCompile;
        material.customProgramCacheKey = source.customProgramCacheKey.bind(source);
        copies.set(source, material);
      }
      return material;
    };
    const swapped: Array<[Drawable, Material | Material[]]> = [];
    const target = this.renderer.getRenderTarget();
    let compiled = false;
    try {
      let ready: Promise<unknown>;
      try {
        for (const extra of extras) scene.add(extra);
        scene.traverse((node) => {
          if (!isDrawable(node)) return;
          swapped.push([node, node.material]);
          node.material = Array.isArray(node.material) ? node.material.map(copy) : copy(node.material);
        });
        // the output color space is part of the program, and it differs between a target and the canvas
        this.renderer.setRenderTarget(this.sceneTarget);
        // everything that reads the scene happens inside this call, only the polling is async
        ready = this.renderer.compileAsync(scene, camera);
      } finally {
        this.renderer.setRenderTarget(target);
        for (const [node, material] of swapped) node.material = material;
        for (const extra of extras) scene.remove(extra);
      }
      await ready;
      compiled = true;
    } finally {
      for (const material of copies.values()) {
        if (compiled && generation === this.warmupGeneration) this.warmedMaterials.add(material);
        else material.dispose();
      }
    }
  }

  clearWarmup(): void {
    this.warmupGeneration += 1;
    for (const material of this.warmedMaterials) material.dispose();
    this.warmedMaterials.clear();
  }

  async warmUpComposite(preset: QualityPreset): Promise<void> {
    const scene = new Scene();
    const geometry = new PlaneGeometry(2, 2);
    scene.add(new Mesh(geometry, this.composite));
    this.setCompositeFeatures(preset);
    try {
      await this.renderer.compileAsync(scene, new OrthographicCamera(-1, 1, 1, -1, 0, 1));
    } finally {
      this.setCompositeFeatures(this.preset);
      geometry.dispose();
    }
  }

  setPreset(preset: QualityPreset): void {
    const rebuild = !this.sceneTarget || preset.msaa !== this.preset.msaa || preset.ao !== this.preset.ao;
    this.preset = preset;
    if (preset.bloom) this.bloom.setLevelCount(preset.bloomLevels);
    this.ssao.setSamples(preset.aoSamples);
    this.setCompositeFeatures(preset);
    if (rebuild) this.rebuildTarget();
  }

  private setCompositeFeatures(preset: QualityPreset): void {
    const changed = ('USE_BLOOM' in this.composite.defines) !== preset.bloom || ('USE_AO' in this.composite.defines) !== preset.ao;
    if (preset.bloom) this.composite.defines.USE_BLOOM = '';
    else delete this.composite.defines.USE_BLOOM;
    if (preset.ao) this.composite.defines.USE_AO = '';
    else delete this.composite.defines.USE_AO;
    if (changed) this.composite.needsUpdate = true;
  }

  /** `sunDirection` points from the world to the sun, it places the light shafts */
  setGrade(grade: ColorGrade, sunDirection?: Vector3): void {
    this.grade = { ...grade };
    if (grade.look > 0) this.look ??= createLookLut();
    if (sunDirection) this.sunDirection.copy(sunDirection);
  }

  /** drawing buffer size in pixels */
  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height && this.sceneTarget) return;
    this.width = w;
    this.height = h;
    this.sceneTarget?.setSize(w, h);
    this.bloom.setSize(w, h);
    this.ssao.setSize(w, h);
    (this.composite.uniforms.resolution.value as Vector2).set(w, h);
    if (!this.sceneTarget) this.rebuildTarget();
  }

  getStats(): PipelineStats {
    return {
      msaa: this.sceneTarget?.samples ?? 0,
      bloom: this.preset.bloom,
      ao: this.preset.ao,
      fxaa: this.preset.fxaa,
      width: this.width,
      height: this.height,
    };
  }

  render(world: Scene, worldCamera: PerspectiveCamera, overlay: Scene | null, overlayCamera: Camera | null): void {
    const renderer = this.renderer;
    const target = this.sceneTarget;
    if (!target) return;
    renderer.setRenderTarget(target);
    renderer.clear(true, true, false);
    renderer.render(world, worldCamera);
    let ao: Texture | null = null;
    if (this.preset.ao && target.depthTexture) {
      ao = this.ssao.compute(renderer, target.depthTexture, worldCamera, this.width, this.height);
    }
    if (overlay && overlayCamera) {
      renderer.setRenderTarget(target);
      renderer.clearDepth();
      renderer.render(overlay, overlayCamera);
    }
    let bloom: Texture | null = null;
    if (this.preset.bloom && this.grade.bloom > 0) {
      const threshold = this.grade.bloomThreshold / Math.max(0.05, this.grade.exposure);
      let shafts: SunShafts | null = null;
      if (this.grade.shafts > 0) {
        // the composite scales the whole chain by the bloom strength, undo that here
        const gain = this.grade.shafts * this.bloom.getLevelCount() / this.grade.bloom;
        shafts = sunShaftsOnScreen(this.sunDirection, worldCamera, gain, this.shafts);
      }
      bloom = this.bloom.render(renderer, target.texture, threshold, shafts);
    }
    const u = this.composite.uniforms;
    u.tScene.value = target.texture;
    u.tBloom.value = bloom;
    u.tAo.value = ao;
    u.tDepth.value = target.depthTexture;
    u.aoOverlay.value = overlay && overlayCamera ? 1 : 0;
    u.bloomStrength.value = bloom ? this.grade.bloom / this.bloom.getLevelCount() : 0;
    u.vignette.value = this.grade.vignette;
    u.fxaa.value = this.preset.fxaa ? 1 : 0;
    u.gradeExposure.value = this.grade.exposure;
    u.gradeWhiteBalance.value = whiteBalanceGains(this.grade.temperature, this.grade.tint, this.wb);
    u.gradeContrast.value = this.grade.contrast;
    u.gradeSaturation.value = this.grade.saturation;
    u.gradeLook.value = this.grade.look;
    u.tLook.value = this.look;
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.clearWarmup();
    this.sceneTarget?.dispose();
    this.sceneTarget?.depthTexture?.dispose();
    this.sceneTarget = null;
    this.bloom.dispose();
    this.ssao.dispose();
    this.look?.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }

  private rebuildTarget(): void {
    const old = this.sceneTarget;
    old?.depthTexture?.dispose();
    old?.dispose();
    // three wants null here, undefined throws inside the depthTexture setter
    const depthTexture = this.preset.ao ? new DepthTexture(this.width, this.height, UnsignedIntType) : null;
    this.sceneTarget = new WebGLRenderTarget(this.width, this.height, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples: this.preset.msaa,
      depthTexture,
    });
    this.sceneTarget.texture.name = 'SceneHdr';
    this.sceneTarget.texture.generateMipmaps = false;
  }
}

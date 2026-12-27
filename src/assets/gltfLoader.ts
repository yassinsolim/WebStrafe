import { LoaderUtils, LoadingManager, TextureLoader, type Texture, type WebGLRenderer } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { backgroundDownload, download, type BackgroundKind } from './download';
import { repairShadingFrames } from './shadingFrames';

/** a texture takes well under a second to transcode; past this the worker is dead */
const TRANSCODE_TIMEOUT_MS = 20_000;
const TRANSCODER_PATH = '/basis/';
const TRANSCODER_FILES = ['basis_transcoder.js', 'basis_transcoder.wasm'];

let ktx2: KTX2Loader | null = null;

/** the parts of KTX2Loader this file reaches into; three keeps them undocumented */
interface TranscoderInternals {
  workerConfig: Record<string, boolean>;
  transcoderPending: Promise<void> | null;
  workerPool: { postMessage(message: unknown, transfer?: Transferable[]): Promise<{ data: unknown }> };
  init(): Promise<void>;
}

/**
 * ktx2 textures (tools/assets/ktx2-textures.ts) transcode to whatever the gpu
 * supports (astc, bc7, etc2...), so they need the renderer once before any glb
 * with them loads. call this right after creating the renderer.
 */
export function configureTextureTranscoder(renderer: WebGLRenderer): void {
  if (ktx2) return;
  const manager = new LoadingManager();
  ktx2 = new KTX2Loader(manager).setTranscoderPath(TRANSCODER_PATH).detectSupport(renderer);
  const internals = ktx2 as unknown as TranscoderInternals;
  downloadTranscoder(internals, manager);
  if (isSoftwareRenderer(renderer)) {
    // software gl decodes compressed blocks on every texture sample, plain rgba is far faster there
    for (const key of Object.keys(internals.workerConfig)) internals.workerConfig[key] = false;
  }
  failDeadTranscodes(internals);
}

/**
 * three's worker pool never hears about a worker that died, and the promise of
 * whatever it was working on stays pending forever, along with the map load
 * that awaits it. answer for the worker instead: the texture fails, the rest loads.
 */
export function failDeadTranscodes({ workerPool }: Pick<TranscoderInternals, 'workerPool'>, timeoutMs = TRANSCODE_TIMEOUT_MS): void {
  const post = workerPool.postMessage.bind(workerPool);
  workerPool.postMessage = (message, transfer) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const dead = new Promise<{ data: unknown }>((resolve) => {
      timer = setTimeout(() => {
        resolve({ data: { type: 'error', error: new Error(`texture transcoder gave no answer in ${timeoutMs / 1000} s`) } });
      }, timeoutMs);
    });
    return Promise.race([post(message, transfer), dead]).finally(() => clearTimeout(timer));
  };
}

/**
 * three fetches the transcoder once, with no retry, and remembers a failure for
 * good. this gets the files through download() and hands three the bytes.
 */
function downloadTranscoder(internals: TranscoderInternals, manager: LoadingManager): void {
  const init = internals.init.bind(internals);
  let ready: Promise<void> | null = null;
  internals.init = () => {
    ready ??= (async () => {
      const files = await Promise.all(TRANSCODER_FILES.map((name) => download(TRANSCODER_PATH + name)));
      const urls = new Map(files.map((bytes, index) => [
        TRANSCODER_PATH + TRANSCODER_FILES[index],
        URL.createObjectURL(new Blob([bytes])),
      ]));
      manager.setURLModifier((url) => urls.get(url) ?? url);
      try {
        await init();
      } finally {
        for (const url of urls.values()) URL.revokeObjectURL(url);
      }
    })().catch((error: unknown) => {
      ready = null;
      internals.transcoderPending = null;
      throw error;
    });
    return ready;
  };
}

/** fetches the transcoder ahead of the first texture */
export async function preloadTextureTranscoder(): Promise<void> {
  await (ktx2 as unknown as TranscoderInternals | null)?.init();
}

function isSoftwareRenderer(renderer: WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return /swiftshader|llvmpipe|softpipe|software/i.test(name);
  } catch {
    return false;
  }
}

/** the configured ktx2 loader, for textures that don't come from a glb (lightmaps) */
export function textureTranscoder(): KTX2Loader | null {
  return ktx2;
}

/**
 * One place to build GLTF loaders so every asset (maps, viewmodels, knives,
 * player models) can use meshopt-compressed GLBs from tools/assets/optimize-glb.ts
 * and ktx2 textures.
 */
export function createGltfLoader(manager?: LoadingManager): GLTFLoader {
  const loader = new GLTFLoader(manager);
  loader.setMeshoptDecoder(MeshoptDecoder);
  if (ktx2) loader.setKTX2Loader(ktx2);
  return loader;
}

let shared: GLTFLoader | null = null;

export function sharedGltfLoader(): GLTFLoader {
  shared ??= createGltfLoader();
  return shared;
}

/** downloads a glb behind whatever the player waits for (see download.ts) and parses it */
export async function loadGlb(url: string, kind?: BackgroundKind): Promise<GLTF> {
  const gltf = await sharedGltfLoader().parseAsync(await backgroundDownload(url, kind), LoaderUtils.extractUrlBase(url));
  repairShadingFrames(gltf.scene);
  return gltf;
}

/** a plain image texture (webp, png), downloaded the same way */
export async function loadImageTexture(url: string): Promise<Texture> {
  const blobUrl = URL.createObjectURL(new Blob([await backgroundDownload(url)]));
  try {
    return await new TextureLoader().loadAsync(blobUrl);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

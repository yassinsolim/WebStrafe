import {
  Box3,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LoadingManager,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Vector3,
} from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { holdBackgroundDownloads, type DownloadProgress } from '../assets/download';
import { createGltfLoader, preloadTextureTranscoder } from '../assets/gltfLoader';
import type { CustomMapRecord, LoadedMap, MapManifestEntry, MapMeta } from './types';
import { resolveSpawn } from './SpawnResolver';
import { alignNormals, decodeMapLightmaps, decodeMapProbes, decodeMapSky, decodeMapTerrain, decodeMapWeather } from './MapEnvironment';
import { MapDownload, type MapBytes } from './MapDownload';
import { createMovementTestScene } from '../movement/MovementTestScene';

/**
 * props carry their baked light per instance (rgb indirect as a square root, alpha the
 * sun's visibility) in `_COLOR_0`, the one name GLTFLoader keeps off the geometry the
 * instances share. it is light and not paint, so it moves to an attribute of its own.
 */
function moveInstanceLight(mesh: InstancedMesh): void {
  const light = mesh.instanceColor;
  if (!light) return;
  const { index, attributes } = mesh.geometry;
  const geometry = new BufferGeometry().setIndex(index);
  for (const [name, attribute] of Object.entries(attributes)) geometry.setAttribute(name, attribute);
  geometry.setAttribute('wsLight', new InstancedBufferAttribute(light.array, light.itemSize, light.normalized));
  mesh.geometry = geometry;
  mesh.instanceColor = null;
}

export interface MapLoadReporter {
  onStage?: (message: string) => void;
  onResolvedUrl?: (url: string) => void;
  /** bytes of all the map's files together; `total` is 0 until every size is known */
  onDownload?: (progress: DownloadProgress) => void;
  onLog?: (message: string) => void;
}

const GENERATED_MAP_ID = 'movement_test_scene';

export class MapLoader {
  private prefetched: MapDownload | null = null;
  private playing: MapDownload | null = null;

  /** downloads the map picked in the menu, so play finds it there; replaces the last one */
  public prefetch(entry: MapManifestEntry): Promise<unknown> {
    // a failed one is started over
    const current = this.prefetched;
    if (current?.entry.id === entry.id && !current.failed) return current.bytes;
    current?.abort();
    this.prefetched = null;
    if (!entry.scenePath || entry.id === GENERATED_MAP_ID) return Promise.resolve();
    this.prefetched = new MapDownload(entry);
    return this.prefetched.bytes;
  }

  private async downloadMap(entry: MapManifestEntry, reporter?: MapLoadReporter): Promise<MapBytes> {
    reporter?.onStage?.('Downloading map');
    const release = holdBackgroundDownloads();
    try {
      // play on another map gives up on the one before
      this.playing?.abort();
      const map = this.takeDownload(entry);
      this.playing = map;
      map.onProgress = (progress) => reporter?.onDownload?.(progress);
      map.onProgress(map.progress);
      // without it the map still loads, only untextured
      const transcoder = preloadTextureTranscoder().catch((error: unknown) => {
        reporter?.onLog?.(`[MapLoader] texture transcoder failed to load: ${String(error)}`);
      });
      const bytes = await map.bytes;
      await transcoder;
      return bytes;
    } finally {
      release();
    }
  }

  public async loadManifestEntry(entry: MapManifestEntry, reporter?: MapLoadReporter): Promise<LoadedMap> {
    if (entry.id === GENERATED_MAP_ID) {
      reporter?.onStage?.(`Generating ${entry.name}`);
      const meta = await this.loadMeta(entry.metaPath, reporter);
      const generated = createMovementTestScene();
      const spawn = resolveSpawn(
        {
          ...meta,
          spawns: meta.spawns && meta.spawns.length > 0
            ? meta.spawns
            : [
                {
                  position: [generated.spawn.x, generated.spawn.y, generated.spawn.z],
                  yawDeg: 180,
                },
              ],
        },
        generated.root,
      );
      return {
        entry,
        meta,
        sceneRoot: generated.root,
        collisionRoot: generated.root.clone(true),
        spawnPosition: spawn.position,
        spawnYawDeg: spawn.yawDeg,
      };
    }

    for (const path of [entry.scenePath, entry.collisionPath, entry.metaPath]) {
      if (path) reporter?.onResolvedUrl?.(this.resolveUrl(path));
    }
    const files = await this.downloadMap(entry, reporter);
    const { meta } = files;
    reporter?.onStage?.('Building collision');
    const loader = this.createLoader(reporter);
    const [sceneRoot, collisionRoot, lightmaps, weather, sky, terrain] = await Promise.all([
      this.parseGlb(loader, files.scene, entry.scenePath),
      this.parseGlb(loader, files.collision ?? files.scene, entry.collisionPath || entry.scenePath),
      decodeMapLightmaps(meta, files.textures, reporter?.onLog),
      decodeMapWeather(meta, files.textures, reporter?.onLog),
      decodeMapSky(meta, files.textures, reporter?.onLog),
      decodeMapTerrain(meta, files.textures, reporter?.onLog),
    ]);
    this.normalizeRenderRoot(sceneRoot);
    this.normalizeCollisionRoot(collisionRoot);
    this.normalizeMapScale(sceneRoot, collisionRoot, meta, reporter);

    const spawn = resolveSpawn(meta, collisionRoot);
    return {
      entry,
      meta,
      sceneRoot,
      collisionRoot,
      spawnPosition: spawn.position,
      spawnYawDeg: spawn.yawDeg,
      lightmaps,
      weather,
      sky,
      terrain,
      probes: decodeMapProbes(meta, files.textures, reporter?.onLog),
    };
  }

  public async loadCustomMap(record: CustomMapRecord, reporter?: MapLoadReporter): Promise<LoadedMap> {
    reporter?.onStage?.('Building collision');
    const root = await this.parseGlb(this.createLoader(reporter), await record.blob.arrayBuffer(), record.name);
    this.normalizeRenderRoot(root);
    const collisionRoot = root.clone(true);
    this.normalizeCollisionRoot(collisionRoot);
    const meta = record.meta ?? this.makeFallbackMeta(record.name, record.id);
    this.normalizeMapScale(root, collisionRoot, meta, reporter);
    const spawn = resolveSpawn(meta, collisionRoot);

    const entry: MapManifestEntry = {
      id: record.id,
      name: record.name,
      author: meta.author,
      source: meta.source,
      license: meta.license,
      scenePath: '',
      collisionPath: '',
      metaPath: '',
    };

    return {
      entry,
      meta,
      sceneRoot: root,
      collisionRoot,
      spawnPosition: spawn.position,
      spawnYawDeg: spawn.yawDeg,
    };
  }

  private createLoader(reporter?: MapLoadReporter): GLTFLoader {
    const manager = new LoadingManager();
    manager.onError = (url) => {
      reporter?.onLog?.(`[MapLoader] LoadingManager error: ${url}`);
    };
    return createGltfLoader(manager);
  }

  /** the prefetch when it is this map's, so nothing it has is downloaded again */
  private takeDownload(entry: MapManifestEntry): MapDownload {
    const prefetched = this.prefetched;
    this.prefetched = null;
    if (prefetched?.entry.id === entry.id && !prefetched.failed) return prefetched;
    prefetched?.abort();
    return new MapDownload(entry);
  }

  private async loadMeta(metaPath: string, reporter?: MapLoadReporter): Promise<MapMeta> {
    const resolvedUrl = this.resolveUrl(metaPath);
    reporter?.onResolvedUrl?.(resolvedUrl);
    const response = await fetch(metaPath);
    if (!response.ok) {
      throw new Error(`Failed to load map meta: ${resolvedUrl} (${response.status} ${response.statusText})`);
    }
    return (await response.json()) as MapMeta;
  }

  private async parseGlb(loader: GLTFLoader, bytes: ArrayBuffer, source: string): Promise<Object3D> {
    try {
      const root = (await loader.parseAsync(bytes, '')).scene ?? new Group();
      root.updateWorldMatrix(true, true);
      return root;
    } catch (error) {
      throw new Error(`Failed to load GLB: ${source}\n${this.formatLoadError(error)}`);
    }
  }

  private normalizeMapScale(
    sceneRoot: Object3D,
    collisionRoot: Object3D,
    meta: MapMeta,
    reporter?: MapLoadReporter,
  ): void {
    const configured = meta.sceneScale;
    const configuredValid = typeof configured === 'number' && Number.isFinite(configured) && configured > 0;
    const autoScale = this.computeAutoScale(collisionRoot);
    const scale = configuredValid ? configured : autoScale;
    if (Math.abs(scale - 1) <= 1e-6) {
      return;
    }

    sceneRoot.scale.multiplyScalar(scale);
    collisionRoot.scale.multiplyScalar(scale);
    sceneRoot.updateWorldMatrix(true, true);
    collisionRoot.updateWorldMatrix(true, true);

    if (!configuredValid && Math.abs(autoScale - 1) > 1e-6) {
      meta.sceneScale = autoScale;
      reporter?.onLog?.(
        `[MapLoader] Applied auto scale ${autoScale.toFixed(6)}. Persist "sceneScale": ${autoScale} in map meta.json.`,
      );
    }
  }

  private computeAutoScale(root: Object3D): number {
    const bounds = new Box3().setFromObject(root);
    if (bounds.isEmpty()) {
      return 1;
    }

    const size = new Vector3();
    bounds.getSize(size);
    const largestDimension = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(largestDimension) || largestDimension <= 1e-6) {
      return 1;
    }
    if (largestDimension <= 5000 && largestDimension >= 5) {
      return 1;
    }

    const targetLargest = 600;
    return targetLargest / largestDimension;
  }

  private resolveUrl(path: string): string {
    try {
      return new URL(path, window.location.href).href;
    } catch {
      return path;
    }
  }

  private formatLoadError(error: unknown): string {
    if (error instanceof Error) {
      return `${error.message}\n${error.stack ?? ''}`.trim();
    }
    if (typeof error === 'string') {
      return error;
    }
    return JSON.stringify(error);
  }

  private makeFallbackMeta(name: string, id: string): MapMeta {
    return {
      id,
      name,
      author: 'Custom',
      source: 'Local import',
      license: 'User supplied',
    };
  }

  private normalizeRenderRoot(root: Object3D): void {
    let meshIndex = 0;
    root.traverse((child) => {
      if (!(child instanceof Mesh)) {
        return;
      }
      meshIndex += 1;
      if (child instanceof InstancedMesh) moveInstanceLight(child);
      else alignNormals(child);

      const source = child.material;
      // unlit gltf materials (KHR_materials_unlit) load as MeshBasicMaterial, keep their texture and colour
      if (source instanceof MeshStandardMaterial || source instanceof MeshBasicMaterial) {
        source.side = DoubleSide;
        source.needsUpdate = true;
      } else {
        const seededColor = new Color().setHSL((meshIndex * 0.14) % 1, 0.36, 0.56);
        child.material = new MeshStandardMaterial({
          color: seededColor,
          roughness: 0.9,
          metalness: 0.05,
          side: DoubleSide,
        });
      }
    });
  }

  private normalizeCollisionRoot(root: Object3D): void {
    root.traverse((child) => {
      if (!(child instanceof Mesh)) {
        return;
      }
      child.geometry.computeVertexNormals();
    });
  }
}

export function vectorToSpawn(v: Vector3): [number, number, number] {
  return [v.x, v.y, v.z];
}

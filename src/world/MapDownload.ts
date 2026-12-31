import { download, type DownloadProgress } from '../assets/download';
import { resolveEnvironment, resolveMapAssetPath } from './MapEnvironment';
import type { MapManifestEntry, MapMeta } from './types';

export interface MapBytes {
  meta: MapMeta;
  scene: ArrayBuffer;
  /** null when the map collides with its own scene */
  collision: ArrayBuffer | null;
  /** lightmaps and sky by their path in meta.json; one that failed to download is missing */
  textures: ReadonlyMap<string, ArrayBuffer>;
}

/** a map plays fine without its lightmaps and sky, so they don't hold it up as long as the rest */
const TEXTURE_ATTEMPTS = 2;

/**
 * every file a manifest map needs, kept in memory: the menu starts it for the
 * selected map, and play picks it up wherever it is.
 */
export class MapDownload {
  readonly bytes: Promise<MapBytes>;
  /** set by whoever shows the progress; `total` is 0 until every size is known */
  onProgress: ((progress: DownloadProgress) => void) | null = null;
  failed = false;
  private readonly files = new Map<string, DownloadProgress>();
  private readonly aborter = new AbortController();
  /** the meta lists the textures, before it arrives the total isn't known */
  private listed = false;

  constructor(readonly entry: MapManifestEntry) {
    this.bytes = this.run();
    // a prefetch nobody picked up fails quietly
    this.bytes.catch(() => undefined);
  }

  abort(): void {
    this.aborter.abort();
  }

  get progress(): DownloadProgress {
    let loaded = 0;
    let total = 0;
    let known = this.listed;
    for (const file of this.files.values()) {
      loaded += file.loaded;
      total += file.total;
      if (file.total === 0) known = false;
    }
    return { loaded, total: known ? total : 0 };
  }

  private async run(): Promise<MapBytes> {
    const { scenePath, collisionPath, metaPath } = this.entry;
    const meta = this.fetch(metaPath).then((bytes) => JSON.parse(new TextDecoder().decode(bytes)) as MapMeta);
    try {
      const [scene, collision, loadedMeta, textures] = await Promise.all([
        this.fetch(scenePath),
        collisionPath ? this.fetch(collisionPath) : null,
        meta,
        meta.then((loaded) => this.fetchTextures(loaded)),
      ]);
      return { meta: loadedMeta, scene, collision, textures };
    } catch (error) {
      // one missing file fails the map, the others have no use anymore
      this.failed = true;
      this.abort();
      throw error;
    }
  }

  private async fetchTextures(meta: MapMeta): Promise<Map<string, ArrayBuffer>> {
    const found = new Map<string, ArrayBuffer>();
    const { lightmaps, sky, terrain, probes } = resolveEnvironment(meta.environment);
    const paths = new Set(lightmaps.flatMap(({ path, weather }) => (weather ? [path, weather] : [path])));
    if (sky?.panorama) paths.add(sky.panorama.path);
    if (terrain) paths.add(terrain.map).add(terrain.hue).add(terrain.detail);
    if (probes) paths.add(probes);
    const downloads = [...paths].map(async (path) => {
      const url = resolveMapAssetPath(path, this.entry.metaPath);
      try {
        found.set(path, await this.fetch(url, TEXTURE_ATTEMPTS));
      } catch (error) {
        this.files.delete(url);
        // eslint-disable-next-line no-console
        if (!this.aborter.signal.aborted) console.warn(`[MapLoader] ${url} failed to download`, error);
      }
    });
    this.listed = true;
    this.report();
    await Promise.all(downloads);
    return found;
  }

  private async fetch(url: string, attempts?: number): Promise<ArrayBuffer> {
    this.files.set(url, { loaded: 0, total: 0 });
    const bytes = await download(url, {
      signal: this.aborter.signal,
      priority: 'high',
      attempts,
      onProgress: ({ loaded, total }) => {
        // a retry starts from zero, but the size it had stays known
        this.files.set(url, { loaded, total: total || this.files.get(url)?.total || 0 });
        this.report();
      },
    });
    this.files.set(url, { loaded: bytes.byteLength, total: bytes.byteLength });
    this.report();
    return bytes;
  }

  private report(): void {
    this.onProgress?.(this.progress);
  }
}

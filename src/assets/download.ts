/**
 * asset downloads for slow, lossy links: byte counts for honest progress, a
 * stall timeout with retries so a dead connection can't hang a loading screen,
 * and background downloads that get out of the way while a map loads.
 */

export interface DownloadProgress {
  loaded: number;
  /** decoded size in bytes, 0 while unknown */
  total: number;
}

export interface DownloadOptions {
  onProgress?: (progress: DownloadProgress) => void;
  signal?: AbortSignal;
  priority?: 'high' | 'low' | 'auto';
  /** no byte for this long drops the connection and tries again */
  stallMs?: number;
  /** tries in total */
  attempts?: number;
}

const STALL_MS = 20_000;
const ATTEMPTS = 4;
const RETRY_DELAY_MS = 600;

/** a response that trying again won't change (404 and friends) */
class RefusedError extends Error {}

export async function download(url: string, options: DownloadOptions = {}): Promise<ArrayBuffer> {
  const attempts = options.attempts ?? ATTEMPTS;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await downloadOnce(url, options);
    } catch (error) {
      if (options.signal?.aborted || error instanceof RefusedError || attempt >= attempts) throw error;
      options.onProgress?.({ loaded: 0, total: 0 });
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
      options.signal?.throwIfAborted();
    }
  }
}

async function downloadOnce(url: string, { onProgress, signal, priority, stallMs = STALL_MS }: DownloadOptions): Promise<ArrayBuffer> {
  signal?.throwIfAborted();
  const attempt = new AbortController();
  const abort = () => attempt.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  let stall: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(stall);
    stall = setTimeout(() => attempt.abort(new Error(`${url} stalled for ${stallMs / 1000} s`)), stallMs);
  };
  try {
    alive();
    const response = await fetch(url, { signal: attempt.signal, priority } as RequestInit);
    if (!response.ok) {
      const message = `${url} answered ${response.status} ${response.statusText}`.trim();
      throw response.status < 500 && response.status !== 408 && response.status !== 429 ? new RefusedError(message) : new Error(message);
    }
    const total = decodedLength(response.headers);
    onProgress?.({ loaded: 0, total });
    if (!response.body) return await response.arrayBuffer();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    const reader = response.body.getReader();
    for (;;) {
      alive();
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.({ loaded, total: Math.max(total, total > 0 ? loaded : 0) });
    }
    const bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    onProgress?.({ loaded, total: loaded });
    return bytes.buffer;
  } finally {
    clearTimeout(stall);
    signal?.removeEventListener('abort', abort);
  }
}

/** Content-Length counts compressed bytes, so our server also sends the size the stream decodes to */
function decodedLength(headers: Headers): number {
  const explicit = Number(headers.get('x-decoded-length'));
  if (explicit > 0) return explicit;
  return headers.has('content-encoding') ? 0 : Number(headers.get('content-length')) || 0;
}

/** 'viewmodel' is what you hold in first person, wanted right after the map; the rest comes last */
export type BackgroundKind = 'viewmodel' | 'rest';

interface Hold {
  except?: BackgroundKind;
  released: Promise<void>;
}

const holds = new Set<Hold>();
const running = new Map<AbortController, BackgroundKind>();

function holdOn(kind: BackgroundKind): Hold | undefined {
  return [...holds].find((hold) => hold.except !== kind);
}

/**
 * stops background downloads (running ones start over later) until the returned
 * function is called, so what the player waits for gets the whole link.
 */
export function holdBackgroundDownloads(except?: BackgroundKind): () => void {
  let resume = (): void => undefined;
  const hold: Hold = {
    except,
    released: new Promise((resolve) => {
      resume = resolve;
    }),
  };
  holds.add(hold);
  for (const [controller, kind] of [...running]) if (kind !== except) controller.abort();
  return () => {
    holds.delete(hold);
    resume();
  };
}

/** a download the player doesn't wait for; it yields to holdBackgroundDownloads */
export async function backgroundDownload(url: string, kind: BackgroundKind = 'rest'): Promise<ArrayBuffer> {
  for (;;) {
    for (let hold = holdOn(kind); hold; hold = holdOn(kind)) await hold.released;
    const controller = new AbortController();
    running.set(controller, kind);
    try {
      return await download(url, { priority: 'low', signal: controller.signal });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      running.delete(controller);
    }
  }
}

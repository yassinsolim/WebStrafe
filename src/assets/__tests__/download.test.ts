import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backgroundDownload, download, holdBackgroundDownloads, type DownloadProgress } from '../download';

const BYTES = new Uint8Array([1, 2, 3, 4]);

/** a response that never ends, the way a dead link looks to fetch */
function silent(signal: AbortSignal): Response {
  return new Response(new ReadableStream({
    start: (controller) => {
      controller.enqueue(BYTES.subarray(0, 1));
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  }));
}

let fetches: string[] = [];

function stubFetch(answer: (url: string, count: number, signal: AbortSignal) => Response): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    fetches.push(url);
    return answer(url, fetches.filter((seen) => seen === url).length, init.signal as AbortSignal);
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  fetches = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('download', () => {
  it('drops a stalled connection and gets the file on the next try', async () => {
    stubFetch((_url, count, signal) => (count === 1 ? silent(signal) : new Response(BYTES)));
    const result = download('/map.glb', { stallMs: 5000 });
    await vi.advanceTimersByTimeAsync(4900);
    expect(fetches).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(new Uint8Array(await result)).toEqual(BYTES);
    expect(fetches).toHaveLength(2);
  });

  it('gives up after its last try instead of hanging', async () => {
    stubFetch((_url, _count, signal) => silent(signal));
    const result = expect(download('/map.glb', { stallMs: 5000, attempts: 2 })).rejects.toThrow('stalled');
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
    expect(fetches).toHaveLength(2);
  });

  it('tries a server error again, not a missing file', async () => {
    stubFetch((url, count) => {
      if (url === '/gone.glb') return new Response(null, { status: 404 });
      return count === 1 ? new Response(null, { status: 503 }) : new Response(BYTES);
    });
    await expect(download('/gone.glb')).rejects.toThrow('404');
    expect(fetches).toEqual(['/gone.glb']);
    const busy = download('/busy.glb');
    await vi.advanceTimersByTimeAsync(5000);
    expect((await busy).byteLength).toBe(4);
  });

  it('counts decoded bytes, whatever Content-Length says about the compressed ones', async () => {
    const totals = async (headers: Record<string, string>) => {
      stubFetch(() => new Response(BYTES, { headers }));
      const seen: DownloadProgress[] = [];
      await download('/map.glb', { onProgress: (progress) => seen.push({ ...progress }) });
      return [seen[0].total, seen.at(-1)];
    };
    const done = { loaded: 4, total: 4 };
    expect(await totals({ 'content-length': '4' })).toEqual([4, done]);
    expect(await totals({ 'content-encoding': 'br', 'content-length': '2', 'x-decoded-length': '4' })).toEqual([4, done]);
    // nobody can know it yet
    expect(await totals({ 'content-encoding': 'br', 'content-length': '2' })).toEqual([0, done]);
  });
});

describe('background downloads', () => {
  it('make way for the map, then start over: the viewmodel first, the rest after it', async () => {
    let answering = false;
    stubFetch((_url, _count, signal) => (answering ? new Response(BYTES) : silent(signal)));
    const arms = backgroundDownload('/arms.glb', 'viewmodel');
    const body = backgroundDownload('/body.glb');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetches).toEqual(['/arms.glb', '/body.glb']);

    const mapDone = holdBackgroundDownloads();
    const viewmodelDone = holdBackgroundDownloads('viewmodel');
    answering = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetches).toHaveLength(2);

    mapDone();
    expect((await arms).byteLength).toBe(4);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetches).toEqual(['/arms.glb', '/body.glb', '/arms.glb']);

    viewmodelDone();
    expect((await body).byteLength).toBe(4);
    expect(fetches.at(-1)).toBe('/body.glb');
  });
});

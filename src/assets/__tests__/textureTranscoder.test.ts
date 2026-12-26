import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PUBLIC_BASIS_DIR, THREE_BASIS_DIR, withoutDynamicCode } from '../../../tools/assets/basis-transcoder';
import { failDeadTranscodes } from '../gltfLoader';

afterEach(() => vi.useRealTimers());

describe('texture transcoder', () => {
  it('is the installed three.js one without code from strings, which the content policy blocks', async () => {
    const served = (await readFile(path.join(PUBLIC_BASIS_DIR, 'basis_transcoder.js'), 'utf8')).replace(/\r\n/g, '\n');
    const original = await readFile(path.join(THREE_BASIS_DIR, 'basis_transcoder.js'), 'utf8');
    // after a three.js update: npx tsx tools/assets/basis-transcoder.ts
    expect(served).toBe(withoutDynamicCode(original));
    expect(served).not.toMatch(/new Function|\beval\(/);
    const wasm = await Promise.all([PUBLIC_BASIS_DIR, THREE_BASIS_DIR].map((dir) => readFile(path.join(dir, 'basis_transcoder.wasm'))));
    expect(wasm[0].equals(wasm[1])).toBe(true);
  });

  it('fails a texture whose worker died, so the map around it still loads', async () => {
    vi.useFakeTimers();
    const answers: Record<string, Promise<unknown>> = {
      alive: Promise.resolve({ data: { type: 'transcode' } }),
      dead: new Promise(() => undefined),
    };
    const workerPool = { postMessage: (message: unknown) => answers[message as string] };
    failDeadTranscodes({ workerPool } as unknown as Parameters<typeof failDeadTranscodes>[0], 1000);
    expect(await workerPool.postMessage('alive')).toEqual({ data: { type: 'transcode' } });
    const dead = workerPool.postMessage('dead');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await dead).toMatchObject({ data: { type: 'error' } });
  });
});

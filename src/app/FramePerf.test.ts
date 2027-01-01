import { describe, expect, it } from 'vitest';
import { FramePerf } from './FramePerf';

describe('FramePerf warmup gating', () => {
  it('starts counting at the frame that crosses warmup, including its delta from the last warmup frame', () => {
    const perf = new FramePerf(100, 50);
    // warmup window covers the first frames; the crossing delta (40->60) is kept
    for (const t of [0, 20, 40, 60, 70]) perf.frame(t);
    perf.cpu(5, 1, 1);
    perf.frame(80);
    perf.cpu(7, 2, 2);
    perf.frame(170);
    perf.cpu(9, 3, 3);
    expect(perf.done).toBe(true);
    const r = perf.result(1, [0, 0]);
    // kept deltas: 20 (40->60), 10 (60->70), 10 (70->80), 90 (80->170)
    expect(r.frames).toBe(4);
    expect(r.frameMsMedian).toBe(20);
    // cpu() called once frameMs is non-empty is recorded, even mid-warmup
    expect(r.cpuMsMedian).toBe(7);
    expect(r.cpuMsP99).toBe(9);
    expect(r.calls).toBe(3);
    expect(r.triangles).toBe(3);
  });

  it('marks done exactly when the frame time reaches warmup + duration', () => {
    const perf = new FramePerf(100, 0);
    perf.frame(0);
    perf.frame(99);
    expect(perf.done).toBe(false);
    perf.frame(100);
    expect(perf.done).toBe(true);
  });
});

describe('FramePerf result statistics', () => {
  it('computes median, p99 and over-threshold counts from frame deltas, with rounding', () => {
    const perf = new FramePerf(60_000, 0);
    // 50 frames of exactly 16 ms each (first call primes the clock, so 51 calls)
    let t = 0;
    perf.frame(t);
    for (let i = 0; i < 50; i++) perf.frame((t += 16));
    const r = perf.result(2, [800, 600]);
    expect(r.pixelRatio).toBe(2);
    expect(r.canvas).toEqual([800, 600]);
    expect(r.frames).toBe(50);
    expect(r.over16).toBe(0);
    expect(r.over33).toBe(0);
    expect(r.frameMsMedian).toBe(16);
    expect(r.fpsMedian).toBe(62.5);
    // worst six samples all report the same rounded 16 ms
    expect(r.worst).toHaveLength(6);
    expect(r.worst[0][0]).toBe(16);
  });

  it('over16/over33 count deltas strictly above 16.7ms and 33.3ms', () => {
    const perf = new FramePerf(60_000, 0);
    perf.frame(0);
    // deltas: 16.7 (not counted), 0.01, 16.71 (counted), 33.31 (counted), 0.01
    perf.frame(16.7);
    perf.frame(16.71);
    perf.frame(33.42);
    perf.frame(66.73);
    const r = perf.result(1, [0, 0]);
    expect(r.over16).toBe(2);
    expect(r.over33).toBe(1);
  });

  it('fps1Low averages the slowest 1% of frames and p99 lands on the slow tail', () => {
    const perf = new FramePerf(60_000, 0);
    // 200 counted frames: 198 of 10 ms, then 2 of 100 ms
    let t = 0;
    perf.frame(t);
    for (let i = 0; i < 198; i++) perf.frame((t += 10));
    perf.frame((t += 100));
    perf.frame((t += 100));
    const r = perf.result(1, [0, 0]);
    expect(r.frames).toBe(200);
    // worst 1% slice = floor(200*0.99)=198 → exactly the two 100ms frames
    expect(r.fps1Low).toBe(10);
    expect(r.frameMsP99).toBe(100);
    expect(r.fpsMedian).toBe(100);
  });
});

describe('FramePerf degenerate inputs', () => {
  it('returns zeroes instead of NaN when nothing was measured', () => {
    const r = new FramePerf(1000).result(1, [0, 0]);
    expect(r.frames).toBe(0);
    expect(r.fpsMedian).toBe(0);
    expect(r.fps1Low).toBe(0);
    expect(r.frameMsP99).toBe(0);
    expect(r.over16).toBe(0);
    expect(r.worst).toEqual([]);
  });

  it('ignores cpu() called before any counted frame', () => {
    const perf = new FramePerf(10, 10);
    perf.cpu(99, 5, 5);
    perf.frame(11);
    const r = perf.result(1, [0, 0]);
    expect(r.cpuMsMedian).toBe(0);
    expect(r.calls).toBe(0);
    // once frames are counted, cpu() samples are recorded
    perf.frame(21);
    perf.cpu(4, 1, 2);
    const r2 = perf.result(1, [0, 0]);
    expect(r2.cpuMsMedian).toBe(4);
    expect(r2.calls).toBe(1);
  });
});

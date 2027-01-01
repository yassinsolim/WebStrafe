import { describe, expect, it, vi } from 'vitest';
import { parseShotRequest } from './shotMode';

describe('parseShotRequest', () => {
  it('returns null when dev tools are off, even with a shot parameter', () => {
    expect(parseShotRequest('?shot=death_island', false)).toBeNull();
    expect(parseShotRequest('', true)).toBeNull(); // no shot id either way
  });

  it('reads the full example query string', () => {
    const request = parseShotRequest('?shot=surf_utopia&weapon=deagle&clip=inspect&t=1.5&yaw=45&pitch=-10'
      + '&pos=1,2,3&time=12:30:15&hud=0&perf=5&scope=2&pr=1.5&dpr=2&adaptive=0&qa=1'
      + '&quality=high&hudDemo=board&cam=4,5,6', true);
    expect(request).not.toBeNull();
    expect(request!.mapId).toBe('surf_utopia');
    expect(request!.weapon).toBe('deagle');
    expect(request!.clip).toBe('inspect');
    expect(request!.t).toBe(1.5);
    expect(request!.yawDeg).toBe(45);
    expect(request!.pitchDeg).toBe(-10);
    expect(request!.position).toEqual([1, 2, 3]);
    expect(request!.camera).toEqual([4, 5, 6]);
    expect(request!.time?.getHours()).toBe(12);
    expect(request!.time?.getMinutes()).toBe(30);
    expect(request!.hud).toBe(false);
    expect(request!.perfSeconds).toBe(5);
    expect(request!.scope).toBe(2);
    expect(request!.pixelRatio).toBe(1.5);
    expect(request!.dpr).toBe(2);
    expect(request!.adaptive).toBe(false);
    expect(request!.qa).toBe(true);
    expect(request!.quality).toBe('high');
    expect(request!.hudDemo).toBe('board');
    expect(request!.viewmodel).toBe(true); // vm was not given
  });

  it('defaults and flags: clip idle, viewmodel off with vm=0, hud on by default', () => {
    const request = parseShotRequest('?shot=map&vm=0', true)!;
    expect(request.clip).toBe('idle');
    expect(request.viewmodel).toBe(false);
    expect(request.hud).toBe(true);
    expect(request.weapon).toBeNull();
    expect(request.perfSeconds).toBe(0);
  });

  it('accepts only known weapons and rejects broken numbers and vectors', () => {
    const katana = parseShotRequest('?shot=m&weapon=katana', true)!;
    expect(katana.weapon).toBe('katana');
    const unknown = parseShotRequest('?shot=m&weapon=rocketlauncher', true)!;
    expect(unknown.weapon).toBeNull();
    const nan = parseShotRequest('?shot=m&yaw=abc&t=NaN&pos=1,2&cam=x,y,z', true)!;
    expect(nan.yawDeg).toBeNull();
    expect(nan.t).toBe(0); // numeric fields fall back to 0
    expect(nan.position).toBeNull();
    expect(nan.camera).toBeNull();
    const empty = parseShotRequest('?shot=m&t=&pos=', true)!;
    expect(empty.t).toBe(0);
    expect(empty.position).toBeNull();
  });

  it('parses the quality preset and the grip check settings', () => {
    const request = parseShotRequest('?shot=m&quality=ultra&gripcheck=1&gripstep=0.05', true)!;
    expect(request.quality).toBe('ultra');
    expect(request.gripCheck).toBe(true);
    expect(request.gripStep).toBe(0.05);
    const off = parseShotRequest('?shot=m&quality=low&adaptive=1&adaptiveLow=30', true)!;
    expect(off.quality).toBe('low');
    expect(off.adaptive).toBe(true);
    expect(off.adaptiveLowFps).toBe(30);
    const unknownQuality = parseShotRequest('?shot=m&quality=cinematic', true)!;
    expect(unknownQuality.quality).toBeNull();
    const badStep = parseShotRequest('?shot=m&gripstep=soon', true)!;
    expect(badStep.gripStep).toBe(0); // NaN clamps to 0
  });

  it('reads clock values as numbers, and hudDemo passes through raw', () => {
    const request = parseShotRequest('?shot=m&time=23:59:59&hudDemo=death', true)!;
    expect(request.time?.getHours()).toBe(23);
    expect(request.time?.getSeconds()).toBe(59);
    expect(request.hudDemo).toBe('death');
  });
});

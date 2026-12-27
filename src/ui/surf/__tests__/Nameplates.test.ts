import { describe, expect, it } from 'vitest';
import { stackPlates, type PlateBox } from '../Nameplates';

const box = (x: number, y: number): PlateBox => ({ x, y, width: 80, height: 16 });

function overlaps(boxes: PlateBox[]): boolean {
  const lifts = stackPlates(boxes);
  return boxes.some((a, i) => boxes.slice(i + 1).some((b, k) => {
    const j = i + 1 + k;
    const ay = a.y - lifts[i];
    const by = b.y - lifts[j];
    return Math.abs(a.x - b.x) < 80 && ay > by - 16 && by > ay - 16;
  }));
}

describe('stackPlates', () => {
  it('leaves plates alone that do not touch', () => {
    expect(stackPlates([box(100, 200), box(300, 200), box(100, 260)])).toEqual([0, 0, 0]);
  });

  it('keeps the nearest plate in place and stacks the others clear of it and each other', () => {
    const boxes = [box(100, 200), box(120, 205), box(90, 190), box(150, 170)];
    expect(stackPlates(boxes)[0]).toBe(0);
    expect(overlaps(boxes)).toBe(false);
  });

  it('jumps over a plate that sits right above the one it was pushed off', () => {
    // the third one starts on the second, whose own lift already moved it
    expect(overlaps([box(100, 200), box(100, 200), box(100, 184)])).toBe(false);
  });
});

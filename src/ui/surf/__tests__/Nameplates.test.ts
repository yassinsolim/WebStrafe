import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { Nameplates, stackPlates, type PlateBox } from '../Nameplates';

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

class FakeElement {
  className = '';
  textContent = '';
  hidden = false;
  readonly style = { transform: '' };
  readonly children: FakeElement[] = [];
  readonly classList = { toggle: () => undefined };
  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: FakeElement): void {
    this.children.push(node);
  }
}

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => new FakeElement() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Nameplates', () => {
  it('follows the camera pose of this frame, not the last drawn one', () => {
    const parent = new FakeElement();
    const plates = new Nameplates(parent as unknown as HTMLElement);
    const camera = new PerspectiveCamera(90, 1, 0.1, 500);
    const players = [{ id: 'a', position: new Vector3(10, -2.05, 0) }];
    const draw = () => plates.update(camera, players, () => ({ name: 'A' }), 1000, 1000);
    draw();
    const plate = parent.children[0].children[0];
    // the player is off to the right of a camera looking down -z
    expect(plate.hidden).toBe(true);

    camera.rotation.y = -Math.PI / 2;
    draw();
    expect(plate.hidden).toBe(false);
    expect(plate.style.transform).toContain('translate(500.0px, 500.0px)');
  });
});

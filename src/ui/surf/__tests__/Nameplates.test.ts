import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Nameplates } from '../Nameplates';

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

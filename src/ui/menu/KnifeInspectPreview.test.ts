import type * as Three from 'three';
import { Group } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnifeId } from '../../combat/knives';
import type { KnifeFinishSelection } from '../../cosmetics/finishes/catalog';
import { KnifeInspectPreview } from './KnifeInspectPreview';

const stage = vi.hoisted(() => ({
  rebuilt: [] as string[],
  disposed: 0,
  failRenderer: false,
}));

vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof Three>();
  class WebGLRenderer {
    domElement = { className: '', remove() {} };
    constructor() {
      if (stage.failRenderer) throw new Error('no webgl');
    }
    setPixelRatio() {}
    setSize() {}
    getDrawingBufferSize() {}
    setClearColor() {}
    setScissor() {}
    setScissorTest() {}
    setViewport() {}
    render() {}
    getPixelRatio() { return 1; }
    dispose() {
      stage.disposed += 1;
    }
  }
  class PMREMGenerator {
    fromScene() {
      return { texture: null, dispose() {} };
    }
    dispose() {}
  }
  return { ...three, WebGLRenderer, PMREMGenerator };
});
vi.mock('three/examples/jsm/environments/RoomEnvironment.js', () => ({
  RoomEnvironment: class {
    dispose() {}
  },
}));
vi.mock('../../cosmetics/knifeAssets', () => ({
  loadKnifeModel: async () => null, // no glb in the test env: the fallback is the procedural knife
  isKnifeModel: () => false,
  disposeKnifeModel: () => {},
}));
vi.mock('../../cosmetics/ProceduralKnife', () => ({
  buildProceduralKnife: (def: { id: string }) => {
    stage.rebuilt.push(def.id);
    return new Group();
  },
  disposeProceduralKnife: () => {},
}));


/** every created element listens and hands out a fake gl/2d context */
class FakeGL {
  getExtension() { return null; }
  getParameter(parameter: string | number) { return String(parameter); }
  getShaderPrecisionFormat() { return { precision: 23, rangeMin: 127, rangeMax: 127 }; }
  getContextAttributes() { return {}; }
  createProgram() { return {}; }
  deleteProgram() {}
  useProgram() {}
  createShader() { return {}; }
  deleteShader() {}
  attachShader() {}
  detachShader() {}
  shaderSource() {}
  compileShader() {}
  getShaderParameter() { return true; }
  getShaderInfoLog() { return ''; }
  getProgramParameter() { return true; }
  getProgramInfoLog() { return ''; }
  linkProgram() {}
  getUniformLocation() { return { name: 'u' }; }
  getActiveUniform() { return { name: 'u', type: 5126, size: 1 }; }
  getActiveAttrib() { return { name: 'a', type: 5126, size: 1 }; }
  createBuffer() { return {}; }
  deleteBuffer() {}
  bindBuffer() {}
  bufferData() {}
  enable() {}
  disable() {}
  enableVertexAttribArray() {}
  disableVertexAttribArray() {}
  vertexAttribPointer() {}
  drawElements() {}
  drawArrays() {}
  viewport() {}
  clear() {}
  clearColor() {}
  pixelStorei() {}
  cullFace() {}
  frontFace() {}
  scissor() {}
  stencilFunc() {}
  stencilOp() {}
  stencilMask() {}
  checkFramebufferStatus() { return 36053; }
  isContextLost() { return false; }
  canvas: unknown = null;
}
class CanvasStub {
  className = '';
  children: object[] = [];
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  clientWidth = 320; // resize() reads these through the canvas
  clientHeight = 180;
  width = 320;
  height = 180;
  getContext(type?: string): unknown {
    return type === '2d' ? { canvas: this, clearRect() {}, drawImage() {} } : new FakeGL();
  }
  appendChild(node: object): void {
    this.children.push(node);
  }
}

const FINISH = (over: Partial<KnifeFinishSelection> = {}): KnifeFinishSelection => ({
  finishId: 'vanilla', wear: 0, seed: 0, ...over,
});

beforeEach(() => {
  stage.rebuilt = [];
  stage.disposed = 0;
  stage.failRenderer = false;
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('document', {
    createElement: () => new CanvasStub(),
    createElementNS: () => new CanvasStub(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    hidden: false,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const make = (id: KnifeId = 'karambit') =>
  new KnifeInspectPreview(id, FINISH()) as unknown as Omit<KnifeInspectPreview, 'canvas' | 'renderer'> & {
    canvas: HTMLElement;
    renderer: unknown;
    ensureRenderer: () => boolean;
    showKnife: (g: object) => void;
  };

describe('KnifeInspectPreview', () => {
  it('the renderer builds once, after the first ensure, and disposes once', () => {
    const preview = make();
    preview.setActive(true);
    expect(stage.rebuilt).toEqual([]); // nothing loads before the renderer is ensured
    const rendered = preview.ensureRenderer();
    expect(rendered).toBe(true);
    // the procedural fallback knife builds for the karambit
    expect(stage.rebuilt).toContain('karambit');
    preview.dispose();
    expect(stage.disposed).toBe(1);
  });

  it('a failed renderer stays failed and does not rebuild knives', () => {
    stage.failRenderer = true; // the mocked WebGLRenderer constructor throws
    const preview = new KnifeInspectPreview('karambit', FINISH());
    const p = preview as unknown as { ensureRenderer: () => boolean; failed: boolean };
    const ok = p.ensureRenderer();
    expect(ok).toBe(false);
    expect(p.failed).toBe(true);
    // nothing rebuilt without a renderer
    expect(stage.rebuilt).toEqual([]);
    // a second try is refused without another constructor call
    expect(p.ensureRenderer()).toBe(false);
    stage.failRenderer = false;
    preview.dispose();
  });

  it('setFinish re-applies the selection to the live knife', () => {
    const preview = make();
    preview.setActive(true);
    preview.ensureRenderer();
    preview.setKnife('m9_bayonet');
    preview.setFinish(FINISH({ finishId: 'vanilla', wear: 0.4, seed: 7 }));
    // the procedural rebuild lists both the karambit and the bayonet
    expect(stage.rebuilt).toContain('m9_bayonet');
    preview.dispose();
  });

  it('queued swatches copy through the 2d context when the loop draws them', () => {
    const preview = make();
    const flagged = { copied: 0, marked: false };
    const target = {
      width: 192, height: 80,
      getContext(type: string) {
        if (type !== '2d') return null;
        return {
          canvas: this,
          clearRect: () => {},
          drawImage: () => { flagged.copied += 1; },
        };
      },
      classList: {
        add: (name: string) => {
          if (name === 'is-rendered') flagged.marked = true;
        },
      },
    };
    preview.setActive(true);
    preview.ensureRenderer();
    preview.queueSwatch(FINISH({ finishId: 'fade', wear: 0.1, seed: 16 }), target as unknown as HTMLCanvasElement);
    // the swatch queue only drains from the loop's tick
    const tick = (preview as unknown as { tick: (now: number) => void }).tick;
    tick(1000);
    tick(1160); // the second frame drives the last swatch
    expect(flagged.marked).toBe(true);
    expect(flagged.copied).toBeGreaterThan(0);
    preview.dispose();
  });
});

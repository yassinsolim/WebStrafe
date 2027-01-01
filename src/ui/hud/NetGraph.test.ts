import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetGraph } from './NetGraph';

/** counts text writes and exposes dataset, the observable parts of the hud */
class CountingElement {
  hidden = false;
  className = '';
  dataset: Record<string, string> = {};
  writes = 0;
  readonly children: CountingElement[] = [];

  private text = '';
  get textContent(): string { return this.text; }
  set textContent(value: string) { this.writes += 1; this.text = value; }

  append(...nodes: CountingElement[]): void { this.children.push(...nodes); }
  appendChild(node: CountingElement): void { this.children.push(node); }
}

describe('NetGraph', () => {
  beforeEach(() => vi.stubGlobal('document', { createElement: () => new CountingElement() }));
  afterEach(() => vi.unstubAllGlobals());

  const graph = () => {
    const parent = new CountingElement() as unknown as HTMLElement;
    const net = new NetGraph(parent);
    const root = (net as unknown as { root: CountingElement }).root;
    const byName = (i: number) => root.children[i];
    return { parent, net, root, byName };
  };

  it('starts hidden, reports the hide through the parent, refreshes once visible', () => {
    const { net, root, byName } = graph();
    expect(root.hidden).toBe(true);
    // updates while hidden do nothing at all
    net.update(16, 0, 20);
    expect(root.children.every((c) => c.writes === 0)).toBe(true);

    net.setVisible(true);
    expect(root.hidden).toBe(false);
    net.update(16, 0, 20);
    // first visible update writes all three lines and bucketizes the ping
    expect(byName(0).textContent).toBe('63 fps'); // 1000/16
    expect(byName(1).textContent).toBe('16.0 ms (max 16.0)');
    expect(byName(2).textContent).toBe('ping 20 ms');
    expect(byName(2).dataset.level).toBe('good');
  });

  it('clears the fps window when hidden, so a fresh unhide restarts the stats', () => {
    const { net, byName } = graph();
    net.setVisible(true);
    for (let t = 0; t < 2_000; t += 16) net.update(16, t, 20); // fill the window
    net.setVisible(false);
    net.setVisible(true);
    net.update(50, 3_000, 20);
    expect(byName(1).textContent).toBe('50.0 ms (max 50.0)'); // window was emptied
  });

  it('refreshes the text on the 250ms cadence, not every frame', () => {
    const { net, byName } = graph();
    net.setVisible(true);
    net.update(16, 0, 20);
    const writesAtStart = byName(0).writes;
    for (let t = 16; t < 240; t += 16) net.update(16, t, 20);
    expect(byName(0).writes).toBe(writesAtStart); // still inside the refresh window
    net.update(16, 250, 20);
    expect(byName(0).writes).toBe(writesAtStart + 1);
  });

  it('labels the ping buckets and replaces missing values with a dash', () => {
    const { net, byName } = graph();
    net.setVisible(true);
    let t = 0;
    const step = (ping: number | null) => { net.update(16, t, ping); t += 300; };
    step(null);
    expect(byName(2).textContent).toBe('ping --');
    expect(byName(2).dataset.level).toBe('none');
    step(Number.NaN);
    expect(byName(2).textContent).toBe('ping --');
    expect(byName(2).dataset.level).toBe('bad'); // NaN is not <60 nor <120, so the label stays 'bad'
    step(59);
    expect(byName(2).dataset.level).toBe('good');
    step(60);
    expect(byName(2).dataset.level).toBe('ok');
    step(119);
    expect(byName(2).dataset.level).toBe('ok');
    step(120);
    expect(byName(2).dataset.level).toBe('bad');
  });
});

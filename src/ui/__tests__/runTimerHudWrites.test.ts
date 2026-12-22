import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunTimerHud, type RunTimerView } from '../surf/RunTimerHud';

/** counts text writes, the part of the hud that costs layout */
class CountingElement {
  hidden = false;
  className = '';
  writes = 0;
  readonly children: CountingElement[] = [];
  readonly classList = { toggle: () => true, add: () => {}, remove: () => {} };
  private text = '';

  get textContent(): string {
    return this.text;
  }

  set textContent(value: string) {
    this.writes += 1;
    this.text = value;
  }

  append(...nodes: CountingElement[]): void {
    this.children.push(...nodes);
  }

  appendChild(node: CountingElement): void {
    this.children.push(node);
  }
}

const VIEW: RunTimerView = {
  phase: 'idle',
  timeMs: 0,
  stage: 1,
  stageCount: 1,
  pbMs: null,
  record: null,
  unranked: 'pvp is on',
};

describe('RunTimerHud', () => {
  beforeEach(() => vi.stubGlobal('document', { createElement: () => new CountingElement() }));
  afterEach(() => vi.unstubAllGlobals());

  it('only touches the text that changed', () => {
    const hud = new RunTimerHud(new CountingElement() as unknown as HTMLElement);
    const root = hud.root as unknown as CountingElement;
    const byClass = (name: string): CountingElement => root.children.find((child) => child.className === name)!;
    const time = byClass('surf-timer-time');
    const tag = byClass('surf-timer-tag');

    for (let frame = 0; frame < 100; frame += 1) hud.render(VIEW, frame * 16);
    expect([time.textContent, time.writes]).toEqual(['--', 1]);
    expect([tag.textContent, tag.writes]).toEqual(['unranked: pvp is on', 1]);

    hud.render({ ...VIEW, phase: 'running', timeMs: 1_000 }, 1_700);
    hud.render({ ...VIEW, phase: 'running', timeMs: 2_000 }, 2_700);
    expect(time.writes).toBe(3);
    expect(tag.writes).toBe(1);

    hud.render({ ...VIEW, unranked: 'noclip' }, 2_800);
    expect(tag.textContent).toBe('unranked: noclip');
  });
});

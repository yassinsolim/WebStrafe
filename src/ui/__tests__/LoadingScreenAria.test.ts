import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoadingScreen } from '../LoadingScreen';
import { StubElement, stubDocument } from './stubElement';

describe('loading screen for screen readers', () => {
  let parent: StubElement;
  let screen: LoadingScreen;
  const bar = () => parent.find((el) => el.getAttribute('role') === 'progressbar')[0];

  beforeEach(() => {
    vi.stubGlobal('document', stubDocument);
    parent = new StubElement('div');
    screen = new LoadingScreen(parent as unknown as HTMLElement);
    screen.show({ id: 'surf_lumen', name: 'Lumen' }, { combat: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the counting percentage out of the live region', () => {
    screen.setProgress(41.6);
    expect(screen.progress.textContent).toBe('42%');
    expect(screen.progress.getAttribute('aria-hidden')).toBe('true');
  });

  it('reports the load as a progressbar, without a value while the size is unknown', () => {
    screen.setProgress(41.6);
    expect(bar().getAttribute('aria-valuenow')).toBe('42');
    screen.setProgress(null);
    expect(bar().getAttribute('aria-valuenow')).toBeNull();
    screen.setProgress(100);
    expect(bar().getAttribute('aria-valuenow')).toBe('100');
  });
});

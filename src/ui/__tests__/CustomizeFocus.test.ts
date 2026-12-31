import { afterEach, expect, it, vi } from 'vitest';
import { defaultLook } from '../../characters/look';
import { CustomizeScreen } from '../customize/CustomizeScreen';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('gives the focus back once the menu is visible again', () => {
  vi.stubGlobal('window', { removeEventListener: vi.fn() });
  vi.stubGlobal('document', { removeEventListener: vi.fn() });
  let menuVisible = false;
  let focused = false;
  // like a browser: an element inside a display:none menu can't take the focus
  const opener = { isConnected: true, focus: () => { focused = menuVisible; } };
  // an opened screen without its dom, closing only touches these fields
  const screen: CustomizeScreen = Object.assign(Object.create(CustomizeScreen.prototype), {
    root: { classList: { remove: vi.fn() } },
    callbacks: { onClose: () => { menuVisible = true; } },
    openedLook: defaultLook(),
    opened: true,
    stage: null,
    restoreFocus: opener,
  });

  screen.close();

  expect(focused).toBe(true);
});

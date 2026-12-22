import { Group, Scene } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CharacterLook } from '../look';
import { defaultLook } from '../look';

const screen = vi.hoisted(() => ({ close: null as ((look: unknown, saved: boolean) => void) | null }));

vi.mock('../../ui/customize/CustomizeScreen', () => ({
  CustomizeScreen: class {
    constructor(_container: unknown, callbacks: { onClose(look: unknown, saved: boolean): void }) {
      screen.close = callbacks.onClose;
    }
    open(): void {}
  },
}));
vi.mock('../LocalAvatar', () => ({
  LocalAvatar: class {
    root = new Group();
    setLook(): void {}
  },
}));
vi.mock('../CharacterFactory', () => ({ loadCharacterLibrary: async () => null }));

const { PlayerCharacter } = await import('../PlayerCharacter');

function build() {
  return new PlayerCharacter({
    container: {} as HTMLElement,
    worldScene: new Scene(),
    team: 'terrorist',
    onLookChanged: () => {},
  });
}

const CUSTOM: CharacterLook = { ...defaultLook('terrorist'), primary: '#12ab34' };

afterEach(() => vi.unstubAllGlobals());

describe('the player look when storage refuses writes', () => {
  it('a saved look survives a side change for the session', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
    });
    const player = build();
    player.openCustomize();
    screen.close!(CUSTOM, true);
    player.setTeam('counterterrorist');
    expect(player.look.primary).toBe('#12ab34');
  });

  it('a cancelled customize still takes the new side\'s default', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    const player = build();
    player.openCustomize();
    screen.close!(defaultLook('terrorist'), false);
    player.setTeam('counterterrorist');
    expect(player.look).toEqual(defaultLook('counterterrorist'));
  });
});

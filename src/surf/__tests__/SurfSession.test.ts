import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { LoadedMap } from '../../world/types';
import type { SurfBoards } from '../SurfBoards';
import { encodeGhost } from '../ghost';

// dom widgets, none of them matter here
vi.mock('../../ui/surf/RunTimerHud', () => ({ RunTimerHud: class {} }));
vi.mock('../../ui/surf/PvpBadge', () => ({ PvpBadge: class {} }));
vi.mock('../../ui/surf/LiveRoomBoard', () => ({ LiveRoomBoard: class {} }));
vi.mock('../../ui/surf/Nameplates', () => ({
  Nameplates: class {
    clear(): void {}
  },
}));

const { SurfSession } = await import('../SurfSession');

const row = { id: 'r', name: 'rec', model: 'terrorist' as const, timeMs: 5000, stageMs: [], pvp: false, hasGhost: true, createdAt: '' };
const ghost = encodeGhost({ ticksPerFrame: 8, frames: [{ x: 0, y: 0, z: 0, yaw: 0 }, { x: 1, y: 0, z: 0, yaw: 0 }] });
const box = { min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] };

describe('SurfSession ghost toggle', () => {
  it('pressing the key on a map without a ghost does not hide the next ghost', async () => {
    const session = new SurfSession({
      container: {} as HTMLElement,
      worldScene: new Scene(),
      boards: {
        fetchMapBoard: async () => [row],
        fetchRecordGhost: async () => ({ name: 'rec', timeMs: 5000, ghost }),
      } as unknown as SurfBoards,
      localName: () => 'me',
      localModel: () => 'terrorist',
      localId: () => null,
      setTransportPvp: () => undefined,
      showStatus: () => undefined,
    });
    expect(session.toggleGhost()).toBe('No ghost for this map yet');

    session.mapActivated({
      entry: { id: 'surf_test' },
      meta: { triggers: [{ id: 's', type: 'start', ...box }, { id: 'f', type: 'finish', ...box }] },
    } as unknown as LoadedMap);
    // the boards answer in microtasks
    await new Promise((resolve) => setImmediate(resolve));
    // the ghost was still on, so this press turns it off
    expect(session.toggleGhost()).toBe('Ghost off');
    expect(session.toggleGhost()).toBe('Ghost on (record)');
  });
});

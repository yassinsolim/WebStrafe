import { describe, it, expect } from 'vitest';
import { OfflineMultiplayer } from './OfflineMultiplayer';
import type { MultiplayerTransport } from './MultiplayerTransport';

describe('OfflineMultiplayer', () => {
  it('never connects, but the map still shows', () => {
    const mp = new OfflineMultiplayer();
    mp.join('surf_utopia', 'solo', 'terrorist');
    mp.connect();
    mp.disconnect();
    expect(mp.getLocalId()).toBe('offline');
    expect(mp.getActiveMapId()).toBe('surf_utopia');
  });

  it('every callback and send is a harmless no-op', () => {
    const mp: MultiplayerTransport = new OfflineMultiplayer();
    mp.onSnapshot = () => {
      throw new Error('no snapshots offline');
    };
    mp.onAttack = () => {
      throw new Error('no attacks offline');
    };
    mp.connect();
    mp.sendState({
      mapId: 'surf_utopia',
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      health: 100,
      weapon: 'knife',
      model: 'terrorist',
      name: 'solo',
      crouch: false,
    } as unknown as Parameters<MultiplayerTransport['sendState']>[0]);
    mp.sendAttack('gun');
    mp.sendFire([0, 0, 0], [0, 0, -1]);
    mp.sendReload();
    mp.sendEquip('knife');
    mp.setRoomContext(null);
    mp.disconnect();
    expect(true).toBe(true);
  });
});

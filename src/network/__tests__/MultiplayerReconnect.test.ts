import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MultiplayerClient } from '../MultiplayerClient';
import type { MultiplayerSnapshot } from '../types';

class FakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  readonly sent: Array<Record<string, unknown>> = [];

  constructor() {
    super();
    FakeWebSocket.instances.push(this);
  }

  /** connects, and answers like the server: a welcome, then the join */
  accept(id: string): void {
    this.readyState = FakeWebSocket.OPEN;
    this.message({ type: 'welcome', id });
    this.dispatchEvent(new Event('open'));
    this.message({ type: 'joined', mapId: 'map1' });
  }

  message(payload: Record<string, unknown>): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) }));
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  drop(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }

  /** a real socket reports its close later, not inside close() */
  close(): void {
    this.readyState = FakeWebSocket.CLOSING;
    setTimeout(() => this.drop(), 10);
  }
}

describe('MultiplayerClient reconnects', () => {
  const sockets = FakeWebSocket.instances;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('WebSocket', FakeWebSocket);
    sockets.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a join while waiting to reconnect opens one socket, not two', () => {
    const client = new MultiplayerClient('ws://test.invalid/ws');
    client.join('map1', 'Player', 'terrorist');
    sockets[0].accept('a');
    sockets[0].drop();

    client.join('map1', 'Player', 'terrorist');
    sockets[1].accept('b');
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(2);
    expect(client.getLocalId()).toBe('b');
    client.disconnect();
  });

  it('the late close of an old socket leaves the new connection alone', () => {
    const client = new MultiplayerClient('ws://test.invalid/ws');
    client.join('map1', 'Player', 'terrorist');
    sockets[0].accept('a');
    client.disconnect();
    client.join('map1', 'Player', 'terrorist');
    sockets[1].accept('b');
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(2);
    expect(client.getLocalId()).toBe('b');
    expect(client.getActiveMapId()).toBe('map1');
    client.disconnect();
  });

  it('a lost connection clears the players it was drawing', () => {
    const client = new MultiplayerClient('ws://test.invalid/ws');
    const snapshots: MultiplayerSnapshot[] = [];
    client.onSnapshot = (s) => { snapshots.push(s); };
    client.join('map1', 'Player', 'terrorist');
    sockets[0].accept('a');
    sockets[0].drop();
    expect(snapshots.at(-1)).toMatchObject({ mapId: 'map1', players: [] });
    client.disconnect();
  });

  it('tells the server the weapon picked while offline', () => {
    const client = new MultiplayerClient('ws://test.invalid/ws');
    client.join('map1', 'Player', 'terrorist');
    client.sendEquip('deagle');
    sockets[0].accept('a');
    expect(sockets[0].sent).toContainEqual({ type: 'equip', weaponId: 'deagle' });
    client.disconnect();
  });
});

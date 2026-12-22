import { decodeCosmetics, encodeCosmetics, type PlayerCosmetics } from './cosmetics';
import { CosmeticsPublisher } from './cosmeticsPublisher';
import type { AttackKind, MultiplayerSnapshot, PlayerModel } from './types';
import { resolveWsUrl } from './endpoints';
import type {
  FireView,
  MultiplayerTransport,
  OutgoingState,
  ShotEvent,
} from './MultiplayerTransport';
import { SendCadence } from '../netcode/SendCadence';

/** server rate limit is 70/s; 30 Hz leaves headroom and matches the snapshot rate */
export const WS_STATE_SEND_HZ = 30;
/** the keepalive ping doubles as the ping measurement, so keep it fairly fresh */
const HEARTBEAT_MS = 2000;

interface DesiredJoin {
  mapId: string;
  name: string;
  model: PlayerModel;
}

export class MultiplayerClient implements MultiplayerTransport {
  private ws: WebSocket | null = null;
  private reconnectHandle: number | null = null;
  private heartbeatHandle: number | null = null;
  private shouldReconnect = true;
  private readonly url: string;

  private desiredJoin: DesiredJoin | null = null;
  private localId: string | null = null;
  private activeMapId = '';
  private combatReady = false;
  private pvp = true;
  private weaponId: string | null = null;
  private latestSnapshotServerTimeMs: number | null = null;
  private readonly sendCadence = new SendCadence(WS_STATE_SEND_HZ);
  private pingSentAtMs: number | null = null;
  private pingMs: number | null = null;

  public onSnapshot: ((snapshot: MultiplayerSnapshot) => void) | null = null;
  public onAttack: ((event: { mapId: string; playerId: string; kind: AttackKind }) => void) | null = null;
  public onHit:
    | ((event: {
      shooterId: string;
      targetId: string;
      weaponId: string;
      damage: number;
      hitbox: string;
      killed: boolean;
      melee?: AttackKind;
      backstab?: boolean;
    }) => void)
    | null = null;
  public onDeath:
    | ((event: { victimId: string; killerId: string; weaponId: string; headshot: boolean }) => void)
    | null = null;
  public onHealth: ((event: { playerId: string; health: number; alive: boolean }) => void) | null = null;
  public onRespawn: ((event: { playerId: string; position: [number, number, number] }) => void) | null = null;
  public onShot: ((event: ShotEvent) => void) | null = null;
  public onConnectedChange: ((connected: boolean) => void) | null = null;
  public onScoreboard: ((rows: Array<{ id: string; kills: number; deaths: number }>) => void) | null = null;

  constructor(url = buildDefaultWsUrl()) {
    this.url = url;
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.shouldReconnect = true;
    this.openSocket();
  }

  public disconnect(): void {
    this.cosmeticsPublisher.dispose();
    this.shouldReconnect = false;
    this.clearReconnect();
    this.clearHeartbeat();
    // drop the reference first: the late close event must not look like a lost connection
    const ws = this.ws;
    this.ws = null;
    this.localId = null;
    this.activeMapId = '';
    this.pingSentAtMs = null;
    this.pingMs = null;
    ws?.close();
    this.setConnected(false);
  }

  public getLocalId(): string | null {
    return this.localId;
  }

  public getActiveMapId(): string {
    return this.activeMapId;
  }

  public getPingMs(): number | null {
    return this.pingMs === null ? null : Math.round(this.pingMs);
  }

  // cosmetics go with the join and as their own message when they change
  // (debounced, at most once a second), never with state or snapshots
  private readonly cosmeticsPublisher = new CosmeticsPublisher((cosmetics) => {
    if (!this.desiredJoin) return;
    this.send({ type: 'cosmetics', ...(cosmetics ? { c: encodeCosmetics(cosmetics) } : {}) });
  }, { debounceMs: 400, minIntervalMs: 1000 });
  /** other players' cosmetics from the server's join roster and change relays */
  private readonly remoteCosmetics = new Map<string, PlayerCosmetics>();

  public join(mapId: string, name: string, model: PlayerModel): void {
    this.desiredJoin = {
      mapId,
      name,
      model,
    };

    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendJoin();
      return;
    }

    this.connect();
  }

  /** pvp opt-in, the server enforces it (see server/index.ts 'pvp') */
  public setPvp(on: boolean): void {
    if (this.pvp === on) return;
    this.pvp = on;
    if (this.activeMapId && this.localId) {
      this.send({ type: 'pvp', on });
    }
  }

  public setCombatReady(ready: boolean): void {
    this.combatReady = ready;
    if (this.activeMapId && this.localId) {
      this.send({ type: 'combat-ready', ready });
    }
  }

  public sendState(state: OutgoingState): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    if (!this.localId || !this.desiredJoin) {
      return;
    }
    const t = state.t ?? Date.now();
    if (!this.sendCadence.due(t)) {
      return;
    }

    this.send({
      type: 'state',
      t: Math.round(t),
      position: roundVec(state.position),
      velocity: roundVec(state.velocity),
      yaw: Math.round(state.yaw * 10000) / 10000,
      pitch: Math.round(state.pitch * 10000) / 10000,
      ...wireDuck(state.duck),
    });
  }

  public sendAttack(kind: AttackKind): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    if (!this.localId || !this.desiredJoin) {
      return;
    }

    this.send({
      type: 'attack',
      kind,
    });
  }

  public sendFire(
    origin: [number, number, number],
    dir: [number, number, number],
    view?: FireView | number,
    melee?: AttackKind,
  ): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    if (!this.localId || !this.desiredJoin) {
      return;
    }
    const fireView: FireView = typeof view === 'number' ? { observedAtMs: view } : view ?? {};
    this.send({
      type: 'fire',
      origin,
      dir,
      observedAtMs: fireView.observedAtMs ?? this.latestSnapshotServerTimeMs,
      targets: fireView.targets,
      t: Date.now(),
      ...(melee ? { melee } : {}),
      // the magazine before this shot; the server takes it over a stale count
      ...(Number.isFinite(fireView.ammo) ? { ammo: fireView.ammo } : {}),
    });
  }

  public sendReload(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.localId) {
      return;
    }
    this.send({ type: 'reload' });
  }

  public sendEquip(weaponId: string): void {
    // kept so a pick made while offline still reaches the server on the join
    this.weaponId = weaponId;
    if (this.activeMapId && this.localId) {
      this.send({ type: 'equip', weaponId });
    }
  }

  // The WebSocket server runs its own authoritative sim; no client host role.
  public setRoomContext(): void {
    // no-op
  }

  private openSocket(): void {
    this.clearReconnect();
    const ws = new WebSocket(this.url);
    this.ws = ws;

    // a socket we already replaced or closed still reports late: ignore it
    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.sendCadence.flush();
      this.setConnected(true);
      this.startHeartbeat();
      this.sendJoin();
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setConnected(false);
      this.clearHeartbeat();
      const mapId = this.activeMapId;
      this.localId = null;
      this.activeMapId = '';
      this.pingSentAtMs = null;
      this.pingMs = null;
      if (mapId) {
        // clear the remote players the game is drawing
        this.onSnapshot?.({ mapId, players: [], serverTimeMs: this.latestSnapshotServerTimeMs ?? Date.now() });
      }

      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    });

    ws.addEventListener('error', () => {
      // no-op: close event handles reconnect path
    });

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return;
      const payload = this.parseMessage(event.data);
      if (!payload || typeof payload.type !== 'string') {
        return;
      }

      switch (payload.type) {
        case 'welcome': {
          if (typeof payload.id === 'string') {
            this.localId = payload.id;
          }
          break;
        }
        case 'joined': {
          if (typeof payload.mapId === 'string') {
            // a roster for the new map follows right after
            this.remoteCosmetics.clear();
            this.activeMapId = payload.mapId;
            this.send({ type: 'combat-ready', ready: this.combatReady });
            if (this.weaponId) this.send({ type: 'equip', weaponId: this.weaponId });
            if (!this.pvp) this.send({ type: 'pvp', on: false });
          }
          break;
        }
        case 'scoreboard': {
          if (payload.mapId !== this.activeMapId || !Array.isArray(payload.rows)) {
            return;
          }
          const rows = (payload.rows as unknown[]).flatMap((row) => {
            if (!Array.isArray(row) || typeof row[0] !== 'string') return [];
            const kills = Number(row[1]);
            const deaths = Number(row[2]);
            return Number.isFinite(kills) && Number.isFinite(deaths) ? [{ id: row[0], kills, deaths }] : [];
          });
          this.onScoreboard?.(rows);
          break;
        }
        case 'snapshot': {
          if (!Array.isArray(payload.players) || typeof payload.mapId !== 'string') {
            return;
          }
          const players = payload.players.filter((entry): entry is MultiplayerSnapshot['players'][number] => {
            if (!entry || typeof entry !== 'object') {
              return false;
            }

            const casted = entry as Record<string, unknown>;
            if (typeof casted.id !== 'string' || typeof casted.name !== 'string') {
              return false;
            }
            if (casted.model !== 'terrorist' && casted.model !== 'counterterrorist') {
              return false;
            }
            if (!isVec3(casted.position) || !isVec3(casted.velocity)) {
              return false;
            }
            if (typeof casted.yaw !== 'number' || typeof casted.pitch !== 'number') {
              return false;
            }
            if (casted.t !== undefined && typeof casted.t !== 'number') {
              return false;
            }
            return true;
          }).map((entry) => {
            const raw = entry as MultiplayerSnapshot['players'][number] & { c?: unknown };
            // older servers still put cosmetics in every row
            const cosmetics = decodeCosmetics(raw.c) ?? this.remoteCosmetics.get(raw.id);
            const { c: _wire, ...rest } = raw;
            const row = cosmetics ? { ...rest, cosmetics } : rest;
            return typeof row.t === 'number' ? { ...row, clock: 'server' } : row;
          });

          const serverTimeMs = typeof payload.serverTimeMs === 'number'
            ? payload.serverTimeMs
            : Date.now();
          this.latestSnapshotServerTimeMs = serverTimeMs;
          this.onSnapshot?.({
            mapId: payload.mapId,
            players,
            serverTimeMs,
          });
          break;
        }
        case 'attack': {
          if (typeof payload.mapId !== 'string' || typeof payload.playerId !== 'string') {
            return;
          }
          if (payload.kind !== 'primary' && payload.kind !== 'secondary') {
            return;
          }
          this.onAttack?.({
            mapId: payload.mapId,
            playerId: payload.playerId,
            kind: payload.kind,
          });
          break;
        }
        case 'hit': {
          if (
            typeof payload.shooterId === 'string' &&
            typeof payload.targetId === 'string' &&
            typeof payload.weaponId === 'string' &&
            typeof payload.damage === 'number' &&
            (payload.hitbox === 'body' || payload.hitbox === 'head') &&
            typeof payload.killed === 'boolean'
          ) {
            this.onHit?.({
              shooterId: payload.shooterId,
              targetId: payload.targetId,
              weaponId: payload.weaponId,
              damage: payload.damage,
              hitbox: payload.hitbox,
              killed: payload.killed,
              ...(payload.melee === 'primary' || payload.melee === 'secondary'
                ? { melee: payload.melee }
                : {}),
              ...(typeof payload.backstab === 'boolean' ? { backstab: payload.backstab } : {}),
            });
          }
          break;
        }
        case 'death': {
          if (
            typeof payload.victimId === 'string' &&
            typeof payload.killerId === 'string' &&
            typeof payload.weaponId === 'string' &&
            typeof payload.headshot === 'boolean'
          ) {
            this.onDeath?.({
              victimId: payload.victimId,
              killerId: payload.killerId,
              weaponId: payload.weaponId,
              headshot: payload.headshot,
            });
          }
          break;
        }
        case 'health': {
          if (
            typeof payload.playerId === 'string' &&
            typeof payload.health === 'number' &&
            typeof payload.alive === 'boolean'
          ) {
            this.onHealth?.({
              playerId: payload.playerId,
              health: payload.health,
              alive: payload.alive,
            });
          }
          break;
        }
        case 'respawn': {
          if (typeof payload.playerId === 'string' && isVec3(payload.position)) {
            this.onRespawn?.({ playerId: payload.playerId, position: payload.position });
          }
          break;
        }
        case 'shot': {
          if (
            typeof payload.sequence === 'number' &&
            Number.isSafeInteger(payload.sequence) &&
            payload.sequence > 0 &&
            (payload.result === 'miss' || payload.result === 'hit' || payload.result === 'kill') &&
            typeof payload.playerId === 'string' &&
            typeof payload.weaponId === 'string' &&
            isVec3(payload.origin) &&
            isVec3(payload.dir)
          ) {
            this.onShot?.({
              sequence: payload.sequence,
              result: payload.result,
              playerId: payload.playerId,
              targetId: typeof payload.targetId === 'string'
                ? payload.targetId
                : undefined,
              origin: payload.origin,
              dir: payload.dir,
              weaponId: payload.weaponId,
              endpoint: isVec3(payload.endpoint) ? payload.endpoint : undefined,
              impactNormal: isVec3(payload.impactNormal)
                ? payload.impactNormal
                : undefined,
            });
          }
          break;
        }
        case 'pong': {
          if (this.pingSentAtMs !== null) {
            const rtt = performance.now() - this.pingSentAtMs;
            this.pingSentAtMs = null;
            this.pingMs = this.pingMs === null ? rtt : this.pingMs * 0.7 + rtt * 0.3;
          }
          break;
        }
        case 'cosmetics': {
          if (!Array.isArray(payload.players)) return;
          for (const entry of payload.players) {
            if (!entry || typeof entry !== 'object' || typeof (entry as { id?: unknown }).id !== 'string') continue;
            const { id, c } = entry as { id: string; c?: unknown };
            const decoded = decodeCosmetics(c);
            if (decoded) this.remoteCosmetics.set(id, decoded);
            else this.remoteCosmetics.delete(id);
          }
          break;
        }
                case 'error': {
          // eslint-disable-next-line no-console
          console.warn('[Multiplayer] server error:', payload.reason ?? 'unknown');
          break;
        }
        default:
          break;
      }
    });
  }

  private sendJoin(): void {
    if (!this.desiredJoin || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    this.send({
      type: 'join',
      mapId: this.desiredJoin.mapId,
      name: this.desiredJoin.name,
      model: this.desiredJoin.model,
      ...this.joinCosmetics(),
    });
  }

  private joinCosmetics(): { c?: ReturnType<typeof encodeCosmetics> } {
    const c = encodeCosmetics(this.cosmeticsPublisher.joined());
    return c ? { c } : {};
  }

  public setCosmetics(cosmetics: PlayerCosmetics | null): void {
    this.cosmeticsPublisher.set(cosmetics);
  }

  private send(payload: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(JSON.stringify(payload));
  }

  private parseMessage(raw: unknown): Record<string, unknown> | null {
    if (typeof raw !== 'string') {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
      }
      return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectHandle !== null) {
      return;
    }
    this.reconnectHandle = window.setTimeout(() => {
      this.reconnectHandle = null;
      this.connect();
    }, 1500);
  }

  private clearReconnect(): void {
    if (this.reconnectHandle === null) {
      return;
    }
    window.clearTimeout(this.reconnectHandle);
    this.reconnectHandle = null;
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    const ping = (): void => {
      this.pingSentAtMs = performance.now();
      this.send({ type: 'ping' });
    };
    ping();
    this.heartbeatHandle = window.setInterval(ping, HEARTBEAT_MS);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatHandle === null) {
      return;
    }
    window.clearInterval(this.heartbeatHandle);
    this.heartbeatHandle = null;
  }

  private setConnected(next: boolean): void {
    this.onConnectedChange?.(next);
  }
}

function buildDefaultWsUrl(): string {
  return resolveWsUrl(import.meta.env, window.location);
}

function roundVec(v: [number, number, number]): [number, number, number] {
  return [Math.round(v[0] * 1000) / 1000, Math.round(v[1] * 1000) / 1000, Math.round(v[2] * 1000) / 1000];
}

function isVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value)
    && value.length === 3
    && typeof value[0] === 'number'
    && typeof value[1] === 'number'
    && typeof value[2] === 'number'
  );
}

/** crouch on the wire in hundredths, left off while standing */
function wireDuck(duck: number | undefined): { duck?: number } {
  const d = Math.round(Math.min(1, Math.max(0, duck ?? 0)) * 100) / 100;
  return d > 0 ? { duck: d } : {};
}

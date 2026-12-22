import { decodeCosmetics, encodeCosmetics, type WireCosmetics } from '../src/network/cosmetics';
import { clampDuck } from '../src/movement/hull';
import crypto from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { Vector3 } from 'three';
import { REMOTE_SHOT_VISUAL_DISTANCE } from '../src/combat/ShotPresentation';
import { CombatArena, SPAWN_PROTECTION_MS } from '../src/combat/CombatArena';
import type { FireOutcome } from '../src/combat/CombatArena';
import { shouldResetCombatEntry } from '../src/combat/CombatEntryPolicy';
import type { KnifeAttack } from '../src/combat/knives';
import type { SegmentBlocked } from '../src/combat/MeleeResolver';
import { isMeleeWeapon, WEAPON_IDS, type WeaponId } from '../src/combat/weapons';
import type { CollisionWorld } from '../src/world/CollisionWorld';
import { BotManager, type BotTarget } from './BotManager';
import { loadHeadlessMap } from './mapCollision';
import { SourceClock } from '../src/netcode/SourceClock';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { clientIp, isOriginAllowed as originAllowed, readOriginPolicy } from './access';

type PlayerModel = 'terrorist' | 'counterterrorist';
type AttackKind = 'primary' | 'secondary';

interface LeaderboardEntry {
  id: string;
  mapId: string;
  name: string;
  timeMs: number;
  model: PlayerModel;
  createdAt: string;
}

type LeaderboardStore = Record<string, LeaderboardEntry[]>;

interface ClientState {
  id: string;
  ws: WebSocket;
  ip: string;
  joined: boolean;
  /** True after the client has sent its first in-world movement state. */
  hasState: boolean;
  /** True only while the player has pointer-locked active gameplay. */
  combatReady: boolean;
  /** opted into pvp. off means immune and harmless; old clients never send it and stay on */
  pvp: boolean;
  hasEnteredCombat: boolean;
  combatPausedAtMs: number | null;
  lastCombatAtMs: number;
  name: string;
  mapId: string;
  model: PlayerModel;
  /** optional knife / armour choices in wire form, relayed on join and change, never in snapshots */
  cosmetics?: WireCosmetics;
  /** cosmetics changed since the last relay to this client's map */
  cosmeticsDirty: boolean;
  position: [number, number, number];
  velocity: [number, number, number];
  yaw: number;
  pitch: number;
  /** server-time of the latest movement sample (dejittered from the client stamp) */
  sampleT: number;
  /** maps this client's wall-clock stamps onto server time */
  clock: SourceClock;
  lastMessageAt: number;
  stateMessageCount: number;
  stateWindowStart: number;
  attackMessageCount: number;
  attackWindowStart: number;
}

interface JsonObject {
  [key: string]: unknown;
}

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DATA_DIR = process.env.WEBSTRAFE_DATA_DIR
  ? path.resolve(process.env.WEBSTRAFE_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
const LEADERBOARD_FILE = path.join(DATA_DIR, 'leaderboard.json');

const PORT = Number.parseInt(process.env.PORT ?? '8787', 10);
const HOST = process.env.HOST ?? '0.0.0.0';
const DEV_MODE = process.env.NODE_ENV !== 'production';
const MAX_HTTP_BODY_BYTES = 4 * 1024;
const MAX_STATE_MESSAGES_PER_SECOND = 70;
const MAX_WEBSOCKET_MESSAGE_BYTES = 2 * 1024;
const SNAPSHOT_RATE_HZ = clampInt(process.env.SNAPSHOT_RATE_HZ, 30, 10, 64);
/** a client whose socket has this much unsent data gets no new snapshots until it drains */
const MAX_BUFFERED_BYTES = 64 * 1024;
const BOT_TICK_HZ = 60;
const ENABLE_BOTS = process.env.ENABLE_BOTS === 'true';
const BOTS_PER_MAP = clampInt(process.env.BOTS_PER_MAP, 1, 0, 8);
const PLAYER_STALE_TIMEOUT_MS = 12000;
const MAP_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const PLAYER_NAME_REGEX = /^[A-Za-z0-9 _\-.]{2,24}$/;

const originPolicy = readOriginPolicy(process.env);
const loopDelay = monitorEventLoopDelay({ resolution: 10 });
loopDelay.enable();
/** how late each scheduled tick fired, ms (kept for /api/health) */
const tickLateness: number[] = [];

let leaderboardStore: LeaderboardStore = {};

// Session tokens: issued by /api/session/start, consumed on leaderboard submission
interface SessionRecord {
  mapId: string;
  startedAt: number;
  used: boolean;
}
const activeSessions = new Map<string, SessionRecord>();
const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
let persistQueue = Promise.resolve();

const requestRate = new Map<string, { count: number; resetAt: number }>();
const clients = new Map<WebSocket, ClientState>();
const arena = new CombatArena({
  spawnProtectionMs: clampInt(process.env.SPAWN_PROTECTION_MS, SPAWN_PROTECTION_MS, 0, 10000),
});
const botManager = new BotManager(arena, BOTS_PER_MAP);
let nextShotSequence = 1;
/** map collision for knife wall checks, loaded on the first swing per map */
const meleeWorlds = new Map<string, CollisionWorld | null>();
const MAX_MELEE_WORLDS = 16;

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

const VALID_WEAPON_IDS: readonly WeaponId[] = WEAPON_IDS;

function parseWeaponId(value: unknown): WeaponId | null {
  return typeof value === 'string' && (VALID_WEAPON_IDS as readonly string[]).includes(value)
    ? (value as WeaponId)
    : null;
}

const server = http.createServer(async (req, res) => {
  const requestUrl = parseRequestUrl(req);
  if (!requestUrl) {
    respondJson(res, 400, { error: 'Malformed request' });
    return;
  }
  const ip = getClientIp(req);

  try {
    if (requestUrl.pathname.startsWith('/api/')) {
      await handleApiRequest(req, res, requestUrl, ip);
      return;
    }

    if (DEV_MODE) {
      respondJson(res, 404, {
        error: 'Not found',
        detail: 'Vite should serve frontend routes during development.',
      });
      return;
    }

    await handleStaticRequest(res, requestUrl.pathname);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(error);
    respondJson(res, 500, {
      error: 'Internal server error',
    });
  }
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_WEBSOCKET_MESSAGE_BYTES,
});

server.on('upgrade', (req, socket, head) => {
  const requestUrl = parseRequestUrl(req);
  if (requestUrl?.pathname !== '/ws') {
    socket.destroy();
    return;
  }

  if (!isOriginAllowed(req.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws, req) => {
  const client: ClientState = {
    id: crypto.randomUUID(),
    ws,
    ip: getClientIp(req),
    joined: false,
    cosmeticsDirty: false,
    hasState: false,
    combatReady: false,
    pvp: true,
    hasEnteredCombat: false,
    combatPausedAtMs: null,
    lastCombatAtMs: Date.now(),
    name: 'Player',
    mapId: '',
    model: 'terrorist',
    position: [0, 0, 0],
    velocity: [0, 0, 0],
    yaw: 0,
    pitch: 0,
    sampleT: Date.now(),
    clock: new SourceClock(),
    lastMessageAt: Date.now(),
    stateMessageCount: 0,
    stateWindowStart: Date.now(),
    attackMessageCount: 0,
    attackWindowStart: Date.now(),
  };

  clients.set(ws, client);
  sendWs(ws, {
    type: 'welcome',
    id: client.id,
    serverTimeMs: Date.now(),
  });

  const joinTimeout = setTimeout(() => {
    if (!client.joined) {
      ws.close(4000, 'join_required');
    }
  }, 10000);

  ws.on('message', (raw) => {
    client.lastMessageAt = Date.now();
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    if (text.length > MAX_WEBSOCKET_MESSAGE_BYTES) {
      ws.close(1009, 'message_too_large');
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      ws.close(1003, 'invalid_json');
      return;
    }

    if (!isObject(payload) || typeof payload.type !== 'string') {
      return;
    }

    switch (payload.type) {
      case 'join': {
        const mapId = parseMapId(payload.mapId);
        const model = parseModel(payload.model);
        const name = parseName(payload.name);
        if (!mapId || !model || !name) {
          sendWs(ws, {
            type: 'error',
            reason: 'invalid_join_payload',
          });
          return;
        }

        // the client re-sends its join on every resume and profile change; in the
        // same map that only updates the profile, never the life or the weapon
        const rejoin = client.joined && client.mapId === mapId;
        client.joined = true;
        client.name = name;
        client.model = model;
        if (!rejoin) {
          client.hasState = false;
          client.combatReady = false;
          client.hasEnteredCombat = false;
          client.combatPausedAtMs = Date.now();
          client.lastCombatAtMs = Date.now();
          client.mapId = mapId;
        }
        clearTimeout(joinTimeout);

        // the join carries the current cosmetics; peers hear on the next relay
        const cosmetics = encodeCosmetics(decodeCosmetics(payload.c));
        // peers in a new map know nothing of this player yet, so only a pick is news
        client.cosmeticsDirty = rejoin
          ? client.cosmeticsDirty || JSON.stringify(cosmetics ?? null) !== JSON.stringify(client.cosmetics ?? null)
          : cosmetics !== undefined;
        client.cosmetics = cosmetics;
        sendWs(ws, {
          type: 'joined',
          id: client.id,
          mapId,
        });
        // everyone already in the map, once
        sendWs(ws, { type: 'cosmetics', players: cosmeticsRoster(mapId, client.id) });
        if (!rejoin) {
          arena.addPlayer(client.id, mapId, 'knife');
          arena.setPvp(client.id, client.pvp);
          botManager.resetTargeting(mapId);
        }
        break;
      }
      case 'pvp': {
        if (!client.joined || typeof payload.on !== 'boolean' || client.pvp === payload.on) {
          return;
        }
        client.pvp = payload.on;
        arena.setPvp(client.id, client.pvp);
        botManager.resetTargeting(client.mapId);
        break;
      }
      case 'cosmetics': {
        if (!client.joined) {
          return;
        }
        // re-encode the decoded form so only validated fields are relayed; a
        // flood of changes still reaches peers at most once per relay tick
        const next = encodeCosmetics(decodeCosmetics(payload.c));
        if (JSON.stringify(next ?? null) !== JSON.stringify(client.cosmetics ?? null)) {
          client.cosmetics = next;
          client.cosmeticsDirty = true;
        }
        break;
      }
      case 'combat-ready': {
        if (!client.joined || typeof payload.ready !== 'boolean') {
          return;
        }
        if (client.combatReady !== payload.ready) {
          const now = Date.now();
          client.combatReady = payload.ready;
          botManager.resetTargeting(client.mapId);
          if (client.combatReady) {
            const cleanEntry = shouldResetCombatEntry({
              alive: arena.isAlive(client.id),
              pausedAtMs: client.combatPausedAtMs,
              lastCombatAtMs: client.lastCombatAtMs,
              nowMs: now,
            });
            if (cleanEntry) {
              const respawn = arena.resetPlayer(client.id, now, client.position);
              broadcastToMap(client.mapId, {
                type: 'health',
                playerId: client.id,
                health: arena.getHealth(client.id) ?? 100,
                alive: true,
              });
              if (respawn) {
                broadcastToMap(client.mapId, { type: 'respawn', ...respawn });
              }
            } else {
              if (!client.hasEnteredCombat) arena.protectSpawn(client.id, now);
              // resuming shows full health on the client; a short pause doesn't heal
              sendWs(ws, {
                type: 'health',
                playerId: client.id,
                health: arena.getHealth(client.id) ?? 100,
                alive: true,
              });
            }
            client.hasEnteredCombat = true;
            client.combatPausedAtMs = null;
          } else {
            client.combatPausedAtMs = now;
            // no more states while paused: publish a pose at rest so peers don't
            // extrapolate the last strafe
            client.velocity = [0, 0, 0];
            client.sampleT = Math.max(client.sampleT, now);
          }
        }
        break;
      }
      case 'state': {
        if (!client.joined) {
          return;
        }

        const now = Date.now();
        if (now - client.stateWindowStart >= 1000) {
          client.stateWindowStart = now;
          client.stateMessageCount = 0;
        }
        client.stateMessageCount += 1;
        if (client.stateMessageCount > MAX_STATE_MESSAGES_PER_SECOND) {
          ws.close(4008, 'state_rate_limit');
          return;
        }

        const position = parseVector3(payload.position, 200000);
        const velocity = parseVector3(payload.velocity, 5000);
        const yaw = parseYaw(payload.yaw);
        const pitch = parseNumber(payload.pitch, -Math.PI, Math.PI);
        if (!position || !velocity || yaw === null || pitch === null) {
          return;
        }

        // clients stamp each sample with their tick time. mapping it through a
        // min-offset clock removes upstream jitter, so the history (and what
        // other players interpolate) follows when the move happened, not when
        // the packet happened to land
        let sampleT = now;
        const clientT = parseNumber(payload.t, 0, Number.MAX_SAFE_INTEGER);
        if (clientT !== null) {
          client.clock.observe(clientT, now);
          sampleT = Math.min(now, client.clock.toLocal(clientT));
        }
        if (sampleT <= client.sampleT && client.hasState) {
          return;
        }
        client.position = position;
        client.hasState = true;
        client.velocity = velocity;
        client.yaw = yaw;
        client.pitch = pitch;
        client.sampleT = sampleT;
        arena.setPosition(client.id, position, client.mapId, sampleT, velocity, yaw, clampDuck(payload.duck));
        break;
      }
      case 'attack': {
        if (!client.joined) {
          return;
        }

        const kind = parseAttackKind(payload.kind);
        if (!kind) {
          return;
        }

        const now = Date.now();
        if (now - client.attackWindowStart >= 1000) {
          client.attackWindowStart = now;
          client.attackMessageCount = 0;
        }
        client.attackMessageCount += 1;
        if (client.attackMessageCount > 24) {
          ws.close(4009, 'attack_rate_limit');
          return;
        }

        broadcastAttack(client.mapId, client.id, kind);
        break;
      }
      case 'fire': {
        if (!client.joined || !client.combatReady) {
          return;
        }
        const origin = parseVector3(payload.origin, 200000);
        const dir = parseVector3(payload.dir, 2);
        if (!origin || !dir) {
          return;
        }
        // optional knife swing kind; anything but a valid kind drops the fire
        const melee = payload.melee === undefined ? undefined : parseAttackKind(payload.melee);
        if (melee === null) {
          return;
        }
        const now = Date.now();
        if (now - client.attackWindowStart >= 1000) {
          client.attackWindowStart = now;
          client.attackMessageCount = 0;
        }
        client.attackMessageCount += 1;
        if (client.attackMessageCount > 24) {
          ws.close(4009, 'attack_rate_limit');
          return;
        }
        const observedAtMs = parseNumber(payload.observedAtMs, 0, now + 1000) ?? undefined;
        const targetTimes = parseTargetTimes(payload.targets, now);
        const mappedSendTime = typeof payload.t === 'number' && Number.isFinite(payload.t) && client.clock.hasOffset()
          ? Math.min(now, client.clock.toLocal(payload.t))
          : undefined;
        const shooterTimeMs = mappedSendTime ?? client.sampleT;
        if (melee !== undefined || isMeleeWeapon(arena.getActiveWeapon(client.id))) {
          const kind: KnifeAttack = melee ?? 'primary';
          const meleeOutcome = arena.handleMelee(client.id, kind, origin, dir, now, {
            observedAtMs,
            targetTimes,
            shooterTimeMs,
            attackTimeMs: mappedSendTime,
            isBlocked: meleeBlockerFor(client.mapId),
          });
          if (meleeOutcome.fired) {
            client.lastCombatAtMs = now;
            broadcastMeleeHit(client.mapId, client.id, origin, dir, meleeOutcome);
          }
          broadcastFireOutcome(client.mapId, meleeOutcome);
          break;
        }
        const outcome = arena.handleFire(client.id, origin, dir, now, undefined, observedAtMs, {
          targetTimes,
          shooterTimeMs,
          clientAmmo: parseNumber(payload.ammo, 0, 1000) ?? undefined,
        });
        if (outcome.fired) {
          client.lastCombatAtMs = now;
          broadcastShot(client.mapId, client.id, origin, dir, outcome);
        }
        broadcastFireOutcome(client.mapId, outcome);
        break;
      }
      case 'reload': {
        if (!client.joined) {
          return;
        }
        arena.reload(client.id, Date.now());
        break;
      }
      case 'equip': {
        if (!client.joined) {
          return;
        }
        const weaponId = parseWeaponId(payload.weaponId);
        if (weaponId) {
          arena.equip(client.id, weaponId);
        }
        break;
      }
      case 'ping': {
        sendWs(ws, { type: 'pong', t: Date.now() });
        break;
      }
      default:
        break;
    }
  });

  ws.on('close', () => {
    clearTimeout(joinTimeout);
    arena.removePlayer(client.id);
    if (client.mapId) botManager.resetTargeting(client.mapId);
    clients.delete(ws);
  });

  ws.on('error', () => {
    arena.removePlayer(client.id);
    if (client.mapId) botManager.resetTargeting(client.mapId);
    clients.delete(ws);
  });
});

function snapshotTick(): void {
  const now = Date.now();

  const respawns = arena.tickRespawns(
    now,
    ENABLE_BOTS ? (id) => botManager.spawnFor(id) : undefined,
  );
  for (const ev of respawns) {
    let mapId: string | null = null;
    if (ENABLE_BOTS && botManager.isBot(ev.playerId)) {
      botManager.onRespawn(ev.playerId, ev.position);
      mapId = botManager.mapOf(ev.playerId);
    } else {
      mapId = [...clients.values()].find((c) => c.id === ev.playerId)?.mapId ?? null;
      if (mapId) {
        botManager.resetTargeting(mapId);
      }
    }
    if (mapId) {
      broadcastToMap(mapId, {
        type: 'respawn',
        playerId: ev.playerId,
        position: ev.position,
      });
      broadcastToMap(mapId, {
        type: 'health',
        playerId: ev.playerId,
        health: arena.getHealth(ev.playerId) ?? 100,
        alive: true,
      });
    }
  }

  const groupedByMap = new Map<string, Array<{
    id: string;
    name: string;
    model: PlayerModel;
    position: [number, number, number];
    velocity: [number, number, number];
    yaw: number;
    pitch: number;
    health: number;
    alive: boolean;
    t: number;
    /** bots leave it out, they're always pvp */
    pvp?: boolean;
    weapon?: string;
  }>>();

  for (const client of clients.values()) {
    if (client.ws.readyState !== WebSocket.OPEN) {
      continue;
    }
    // no pose for this map yet: the zeroes would draw them at the origin
    if (!client.joined || !client.hasState) {
      continue;
    }
    if (now - client.lastMessageAt > PLAYER_STALE_TIMEOUT_MS) {
      client.ws.close(4001, 'timed_out');
      continue;
    }

    const list = groupedByMap.get(client.mapId) ?? [];
    list.push({
      id: client.id,
      name: client.name,
      model: client.model,
      position: client.position,
      velocity: client.velocity,
      yaw: client.yaw,
      pitch: client.pitch,
      health: arena.getHealth(client.id) ?? 100,
      alive: arena.isAlive(client.id),
      t: client.sampleT,
      pvp: client.pvp,
      weapon: arena.getActiveWeapon(client.id) ?? undefined,
    });
    groupedByMap.set(client.mapId, list);
  }

  if (ENABLE_BOTS) {
    for (const [mapId, list] of groupedByMap) {
      for (const row of botManager.snapshotRows(mapId)) {
        list.push(row);
      }
    }
  }

  for (const client of clients.values()) {
    if (!client.joined || client.ws.readyState !== WebSocket.OPEN) {
      continue;
    }
    // skip, don't queue: a stale snapshot behind a full buffer is worthless and
    // only adds latency to the next one
    if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      continue;
    }
    const players = groupedByMap.get(client.mapId) ?? [];
    sendWs(client.ws, {
      type: 'snapshot',
      mapId: client.mapId,
      players: players.map(quantizeRow),
      serverTimeMs: now,
    });
  }
}

// setInterval drifts late and bunches under load; schedule against an ideal
// timeline instead so snapshots leave at an even cadence
scheduleFixedRate(SNAPSHOT_RATE_HZ, snapshotTick);
// changed cosmetics are relayed at 1 hz; changes in between collapse into one
scheduleFixedRate(1, relayCosmetics);

if (ENABLE_BOTS) {
  const botDt = 1 / BOT_TICK_HZ;
  let sincePrune = 0;
  scheduleFixedRate(BOT_TICK_HZ, () => {
    const mapsWithHumans = new Set<string>();
    const targetsByMap = new Map<string, BotTarget[]>();
    for (const client of clients.values()) {
      if (!client.joined || client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      mapsWithHumans.add(client.mapId);
      botManager.requestMap(client.mapId);
      // Keep an empty candidate list while the player is loading/menu-bound or
      // spawn-protected. BotManager can then populate the shared staging pad for
      // snapshots without treating that player as an aim target.
      if (!targetsByMap.has(client.mapId)) {
        targetsByMap.set(client.mapId, []);
      }
      if (
        !client.hasState
        || !client.combatReady
        || !client.pvp
        || arena.isSpawnProtected(client.id, Date.now())
      ) {
        // Menu/map-loading clients either still have the [0,0,0] sentinel or
        // explicitly left active pointer-locked play. Bots forget them until a
        // fresh combat-ready transition and spawn grace grant a new reaction window.
        continue;
      }
      const list = targetsByMap.get(client.mapId) ?? [];
      list.push({
        id: client.id,
        feet: new Vector3(client.position[0], client.position[1], client.position[2]),
        alive: arena.isAlive(client.id),
        viewYawRad: client.yaw,
        viewPitchRad: client.pitch,
      });
      targetsByMap.set(client.mapId, list);
    }

    botManager.tick(botDt, targetsByMap, Date.now());

    // Bots fire through the authoritative arena, with the same broadcasts as
    // human fire. LOS is already checked server-side in collectFireEvents.
    const now = Date.now();
    for (const ev of botManager.collectFireEvents()) {
      const outcome = arena.handleFire(
        ev.id,
        ev.origin,
        ev.dir,
        now,
        ev.worldImpact?.distance,
      );
      if (outcome.fired) {
        botManager.onShotFired(ev.id);
        broadcastShot(ev.mapId, ev.id, ev.origin, ev.dir, outcome, ev.worldImpact);
      }
      broadcastFireOutcome(ev.mapId, outcome);
    }
    botManager.maintainAmmo(now);

    sincePrune += botDt;
    if (sincePrune >= 2) {
      sincePrune = 0;
      botManager.pruneEmptyMaps(mapsWithHumans);
    }
  });
}

async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ip: string,
): Promise<void> {
  if (req.method === 'GET' && url.pathname === '/api/health') {
    respondJson(res, 200, {
      ok: true,
      mode: DEV_MODE ? 'dev' : 'production',
      region: process.env.FLY_REGION ?? null,
      clients: clients.size,
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
      eventLoopP99Ms: +(loopDelay.percentile(99) / 1e6).toFixed(2),
      tickLateP99Ms: +percentile(tickLateness, 99).toFixed(2),
      tickLateMaxMs: +Math.max(0, ...tickLateness).toFixed(2),
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/leaderboard') {
    const mapId = parseMapId(url.searchParams.get('mapId')) ?? 'surf_prismline';
    const entries = (leaderboardStore[mapId] ?? []).slice(0, 20);
    respondJson(res, 200, {
      mapId,
      entries,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/session/start') {
    if (!isJsonContentType(req.headers['content-type'])) {
      respondJson(res, 415, { error: 'Content-Type must be application/json' });
      return;
    }
    let payload: unknown;
    try {
      payload = await readJsonBody(req, MAX_HTTP_BODY_BYTES);
    } catch {
      respondJson(res, 400, { error: 'Invalid JSON payload' });
      return;
    }
    if (!isObject(payload)) {
      respondJson(res, 400, { error: 'Invalid payload' });
      return;
    }
    const mapId = parseMapId(payload.mapId);
    if (!mapId) {
      respondJson(res, 400, { error: 'Invalid mapId' });
      return;
    }
    // Prune expired sessions
    const now = Date.now();
    for (const [token, session] of activeSessions.entries()) {
      if (now - session.startedAt > SESSION_TTL_MS) {
        activeSessions.delete(token);
      }
    }
    const sessionToken = crypto.randomUUID();
    activeSessions.set(sessionToken, { mapId, startedAt: now, used: false });
    respondJson(res, 200, { sessionToken });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/leaderboard') {
    if (!checkRateLimit(`lb:${ip}`, 20, 60_000)) {
      respondJson(res, 429, {
        error: 'Too many requests',
      });
      return;
    }

    if (!isJsonContentType(req.headers['content-type'])) {
      respondJson(res, 415, {
        error: 'Content-Type must be application/json',
      });
      return;
    }

    let payload: unknown;
    try {
      payload = await readJsonBody(req, MAX_HTTP_BODY_BYTES);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('Payload too large')) {
        respondJson(res, 413, { error: 'Payload too large' });
        return;
      }
      respondJson(res, 400, { error: 'Invalid JSON payload' });
      return;
    }
    if (!isObject(payload)) {
      respondJson(res, 400, { error: 'Invalid payload' });
      return;
    }

    const mapId = parseMapId(payload.mapId);
    const name = parseName(payload.name);
    const timeMs = parseInteger(payload.timeMs, 500, 3_600_000);
    const model = parseModel(payload.model);

    if (!mapId || !name || timeMs === null || !model) {
      respondJson(res, 400, {
        error: 'Invalid leaderboard payload',
      });
      return;
    }

    const sessionToken = typeof payload.sessionToken === 'string' ? payload.sessionToken.trim() : null;
    if (!sessionToken) {
      respondJson(res, 400, { error: 'sessionToken is required' });
      return;
    }
    const sessionRecord = activeSessions.get(sessionToken);
    if (!sessionRecord) {
      respondJson(res, 403, { error: 'Invalid or expired session token' });
      return;
    }
    if (sessionRecord.used) {
      respondJson(res, 403, { error: 'Session token already used' });
      return;
    }
    if (sessionRecord.mapId !== mapId) {
      respondJson(res, 403, { error: 'Session token mapId mismatch' });
      return;
    }
    // Mark session as used before committing the entry
    sessionRecord.used = true;

    const entry: LeaderboardEntry = {
      id: crypto.randomUUID(),
      mapId,
      name,
      timeMs,
      model,
      createdAt: new Date().toISOString(),
    };

    const list = leaderboardStore[mapId] ?? [];
    list.push(entry);
    list.sort((a, b) => a.timeMs - b.timeMs || a.createdAt.localeCompare(b.createdAt));
    leaderboardStore[mapId] = list.slice(0, 100);
    queueLeaderboardPersist();

    respondJson(res, 201, {
      ok: true,
      entry,
      entries: leaderboardStore[mapId].slice(0, 20),
    });
    return;
  }

  respondJson(res, 404, {
    error: 'API route not found',
  });
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of req) {
    const asBuffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += asBuffer.length;
    if (size > maxBytes) {
      throw new Error('Payload too large');
    }
    chunks.push(asBuffer);
  }

  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text.length === 0) {
    return {};
  }
  return JSON.parse(text);
}

function respondJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  addSecurityHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

async function handleStaticRequest(res: ServerResponse, pathname: string): Promise<void> {
  const normalizedPathname = pathname === '/' ? '/index.html' : pathname;
  const resolvedPath = path.resolve(DIST_DIR, `.${normalizedPathname}`);

  if (!resolvedPath.startsWith(DIST_DIR)) {
    respondJson(res, 403, {
      error: 'Forbidden',
    });
    return;
  }

  const indexPath = path.join(DIST_DIR, 'index.html');
  const candidate = await statSafe(resolvedPath);

  let filePath = resolvedPath;
  if (!candidate?.isFile()) {
    filePath = indexPath;
  }

  const stat = await statSafe(filePath);
  if (!stat?.isFile()) {
    respondJson(res, 404, {
      error: 'Build output not found. Run "npm run build" first.',
    });
    return;
  }

  addSecurityHeaders(res);
  res.statusCode = 200;
  res.setHeader('Content-Type', getContentType(path.extname(filePath)));
  createReadStream(filePath).pipe(res);
}

async function statSafe(filePath: string): Promise<import('node:fs').Stats | null> {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

function getContentType(extension: string): string {
  const ext = extension.toLowerCase();
  switch (ext) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
      return 'application/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.glb':
      return 'model/gltf-binary';
    case '.gltf':
      return 'model/gltf+json';
    default:
      return 'application/octet-stream';
  }
}

function addSecurityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // Restrict sources: game uses Three.js (inline scripts/styles via Vite), WebGL, and audio.
  // meshopt-compressed glbs decode in wasm and gltf textures arrive as blob: urls
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "connect-src 'self' ws: wss: blob:",
      "worker-src blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  // HSTS: only send over HTTPS connections (not during local dev on plain HTTP).
  if (!DEV_MODE) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function checkRateLimit(key: string, maxCount: number, windowMs: number): boolean {
  const now = Date.now();
  const current = requestRate.get(key);
  if (!current || now >= current.resetAt) {
    requestRate.set(key, {
      count: 1,
      resetAt: now + windowMs,
    });
    return true;
  }

  if (current.count >= maxCount) {
    return false;
  }

  current.count += 1;
  requestRate.set(key, current);
  return true;
}

function isJsonContentType(contentType: string | string[] | undefined): boolean {
  if (!contentType) {
    return false;
  }
  const value = Array.isArray(contentType) ? contentType[0] : contentType;
  return value.toLowerCase().includes('application/json');
}

function parseMapId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim();
  if (!MAP_ID_REGEX.test(normalized)) {
    return null;
  }
  return normalized;
}

function parseName(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!PLAYER_NAME_REGEX.test(normalized)) {
    return null;
  }
  return normalized;
}

function parseModel(value: unknown): PlayerModel | null {
  if (value === 'terrorist' || value === 'counterterrorist') {
    return value;
  }
  return null;
}

function parseAttackKind(value: unknown): AttackKind | null {
  if (value === 'primary' || value === 'secondary') {
    return value;
  }
  return null;
}

function parseInteger(value: unknown, min: number, max: number): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const rounded = Math.round(parsed);
  if (rounded < min || rounded > max) {
    return null;
  }
  return rounded;
}

function parseNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  if (value < min || value > max) {
    return null;
  }
  return value;
}

/** Any finite angle, wrapped to [-PI, PI]: the client's yaw keeps counting past a full turn. */
function parseYaw(value: unknown): number | null {
  const yaw = parseNumber(value, -Number.MAX_VALUE, Number.MAX_VALUE);
  return yaw === null ? null : Math.atan2(Math.sin(yaw), Math.cos(yaw));
}

/** null when the request line or Host header doesn't make a URL (`GET //`, `Host: a b`) */
function parseRequestUrl(req: http.IncomingMessage): URL | null {
  try {
    return new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  } catch {
    return null;
  }
}

function parseVector3(value: unknown, absLimit: number): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) {
    return null;
  }

  const x = parseNumber(value[0], -absLimit, absLimit);
  const y = parseNumber(value[1], -absLimit, absLimit);
  const z = parseNumber(value[2], -absLimit, absLimit);
  if (x === null || y === null || z === null) {
    return null;
  }
  return [x, y, z];
}

/** per-target rewind times from a fire message, bounded to a sane window */
function parseTargetTimes(value: unknown, nowMs: number): Record<string, number> | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const out: Record<string, number> = {};
  let count = 0;
  for (const [id, t] of Object.entries(value)) {
    if (count >= 32 || id.length > 64) break;
    if (typeof t !== 'number' || !Number.isFinite(t) || t > nowMs + 1000 || t < nowMs - 5000) continue;
    out[id] = t;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/** mm/cm-level precision is plenty on the wire and cuts snapshot json ~40% */
function quantizeRow<T extends {
  position: [number, number, number];
  velocity: [number, number, number];
  yaw: number;
  pitch: number;
  t: number;
}>(row: T): T {
  return {
    ...row,
    position: [round3(row.position[0]), round3(row.position[1]), round3(row.position[2])],
    velocity: [round3(row.velocity[0]), round3(row.velocity[1]), round3(row.velocity[2])],
    yaw: round4(row.yaw),
    pitch: round4(row.pitch),
    t: Math.round(row.t),
  };
}

/**
 * Runs `fn` at `hz` against an ideal schedule. Late wakeups are absorbed by the
 * next wait instead of accumulating; if the process stalls longer than a few
 * periods the schedule resets rather than firing a burst of catch-up ticks.
 */
function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function scheduleFixedRate(hz: number, fn: () => void): void {
  const periodMs = 1000 / hz;
  let next = performance.now() + periodMs;
  const run = (): void => {
    const now = performance.now();
    tickLateness.push(Math.max(0, now - next));
    if (tickLateness.length > 2000) tickLateness.splice(0, tickLateness.length - 2000);
    if (now - next > periodMs * 4) {
      next = now;
    }
    next += periodMs;
    try {
      fn();
    } finally {
      setTimeout(run, Math.max(0, next - performance.now()));
    }
  };
  setTimeout(run, periodMs);
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getClientIp(req: IncomingMessage): string {
  return clientIp(req.headers, req.socket.remoteAddress, process.env.TRUST_PROXY);
}

function isOriginAllowed(origin: string | undefined): boolean {
  return originAllowed(origin, originPolicy);
}

/** kills and deaths per map for the live room board, sent every 2 s */
const roomScores = new Map<string, Map<string, { kills: number; deaths: number }>>();

function recordRoomKill(mapId: string, killerId: string, victimId: string): void {
  const scores = roomScores.get(mapId) ?? new Map<string, { kills: number; deaths: number }>();
  roomScores.set(mapId, scores);
  const victim = scores.get(victimId) ?? { kills: 0, deaths: 0 };
  victim.deaths += 1;
  scores.set(victimId, victim);
  if (killerId && killerId !== victimId) {
    const killer = scores.get(killerId) ?? { kills: 0, deaths: 0 };
    killer.kills += 1;
    scores.set(killerId, killer);
  }
}

setInterval(() => {
  for (const [mapId, scores] of roomScores) {
    const present = new Set([...clients.values()].filter((c) => c.joined && c.mapId === mapId).map((c) => c.id));
    if (present.size === 0) {
      roomScores.delete(mapId);
      continue;
    }
    const rows = [...scores.entries()]
      .filter(([id]) => present.has(id) || id.startsWith('bot:'))
      .sort((a, b) => b[1].kills - a[1].kills || a[1].deaths - b[1].deaths)
      .slice(0, 16)
      .map(([id, score]) => [id, score.kills, score.deaths]);
    broadcastToMap(mapId, { type: 'scoreboard', mapId, rows });
  }
}, 2000).unref?.();

/** every joined player's cosmetics in a map, for a client that just joined it */
function cosmeticsRoster(mapId: string, except: string): Array<{ id: string; c?: WireCosmetics }> {
  const out: Array<{ id: string; c?: WireCosmetics }> = [];
  for (const client of clients.values()) {
    if (client.joined && client.mapId === mapId && client.id !== except && client.cosmetics) out.push({ id: client.id, c: client.cosmetics });
  }
  return out;
}

/**
 * relays changed cosmetics to each map at a low fixed rate, apart from the
 * 30 hz snapshots: a change costs one small message per peer, idle rooms cost
 * nothing. a missing `c` means the player cleared theirs.
 */
function relayCosmetics(): void {
  const byMap = new Map<string, Array<{ id: string; c?: WireCosmetics }>>();
  for (const client of clients.values()) {
    if (!client.cosmeticsDirty) continue;
    client.cosmeticsDirty = false;
    if (!client.joined) continue;
    const list = byMap.get(client.mapId) ?? [];
    list.push(client.cosmetics ? { id: client.id, c: client.cosmetics } : { id: client.id });
    byMap.set(client.mapId, list);
  }
  if (byMap.size === 0) return;
  // each player hears about everyone else, not their own echo
  for (const client of clients.values()) {
    const changed = client.joined ? byMap.get(client.mapId) : undefined;
    if (!changed) continue;
    const players = changed.filter((row) => row.id !== client.id);
    if (players.length > 0) sendWs(client.ws, { type: 'cosmetics', players });
  }
}

function broadcastToMap(mapId: string, payload: Record<string, unknown>): void {
  for (const client of clients.values()) {
    if (!client.joined || client.mapId !== mapId) {
      continue;
    }
    sendWs(client.ws, payload);
  }
}

function broadcastFireOutcome(mapId: string, outcome: FireOutcome): void {
  if (outcome.hit) {
    const now = Date.now();
    for (const client of clients.values()) {
      if (client.id === outcome.hit.targetId) {
        client.lastCombatAtMs = now;
        break;
      }
    }
    broadcastToMap(mapId, { type: 'hit', ...outcome.hit });
    const victim = outcome.hit.targetId;
    broadcastToMap(mapId, {
      type: 'health',
      playerId: victim,
      health: arena.getHealth(victim) ?? 0,
      alive: arena.isAlive(victim),
    });
  }
  if (outcome.death) {
    recordRoomKill(mapId, outcome.death.killerId, outcome.death.victimId);
    broadcastToMap(mapId, { type: 'death', ...outcome.death });
  }
}

/** Broadcasts a visible gunshot (tracer/muzzle) for a fired gun. Knives are skipped. */
function broadcastShot(
  mapId: string,
  playerId: string,
  origin: [number, number, number],
  dir: [number, number, number],
  outcome: FireOutcome,
  worldImpact?: {
    point: [number, number, number];
    normal: [number, number, number];
  },
): void {
  const weaponId = arena.getActiveWeapon(playerId);
  if (!weaponId || isMeleeWeapon(weaponId)) {
    return;
  }
  const direction = new Vector3(dir[0], dir[1], dir[2]);
  const payload: Record<string, unknown> = {
    type: 'shot',
    sequence: nextShotSequence++,
    result: outcome.death ? 'kill' : outcome.hit ? 'hit' : 'miss',
    playerId,
    targetId: outcome.hit?.targetId,
    origin,
    dir,
    weaponId,
  };
  if (
    outcome.impactDistance !== undefined
    && Number.isFinite(outcome.impactDistance)
    && direction.lengthSq() > 1e-8
  ) {
    direction.normalize();
    const endpoint = new Vector3(origin[0], origin[1], origin[2])
      .addScaledVector(direction, outcome.impactDistance);
    payload.endpoint = [endpoint.x, endpoint.y, endpoint.z];
    payload.impactNormal = [-direction.x, -direction.y, -direction.z];
  } else if (worldImpact) {
    payload.endpoint = worldImpact.point;
    payload.impactNormal = worldImpact.normal;
  } else if (direction.lengthSq() > 1e-8) {
    direction.normalize();
    const endpoint = new Vector3(origin[0], origin[1], origin[2])
      .addScaledVector(direction, REMOTE_SHOT_VISUAL_DISTANCE);
    payload.endpoint = [endpoint.x, endpoint.y, endpoint.z];
    payload.impactNormal = [-direction.x, -direction.y, -direction.z];
  }
  broadcastToMap(mapId, payload);
}

/**
 * Confirmed knife hits go out as a 'shot' with weaponId 'knife' and the contact
 * point, so the victim gets the incoming-damage cue and everyone can draw a
 * blood puff. Misses need nothing beyond the client's 'attack' broadcast.
 */
function broadcastMeleeHit(
  mapId: string,
  playerId: string,
  origin: [number, number, number],
  dir: [number, number, number],
  outcome: FireOutcome,
): void {
  if (!outcome.hit || !outcome.impactPoint) {
    return;
  }
  const direction = new Vector3(dir[0], dir[1], dir[2]);
  if (direction.lengthSq() > 1e-8) direction.normalize();
  broadcastToMap(mapId, {
    type: 'shot',
    sequence: nextShotSequence++,
    result: outcome.death ? 'kill' : 'hit',
    playerId,
    targetId: outcome.hit.targetId,
    origin,
    dir,
    weaponId: outcome.hit.weaponId,
    endpoint: outcome.impactPoint,
    impactNormal: [-direction.x, -direction.y, -direction.z],
  });
}

/**
 * Wall test for knife swings on maps whose collision the server has loaded.
 * Loading starts on the first swing and is shared with the bot loader's cache;
 * until it lands (or for maps without collision) swings are unblocked, the
 * same residual gun shots already have here.
 */
function meleeBlockerFor(mapId: string): SegmentBlocked | undefined {
  if (!meleeWorlds.has(mapId)) {
    if (meleeWorlds.size >= MAX_MELEE_WORLDS) {
      const oldest = meleeWorlds.keys().next().value;
      if (oldest !== undefined) meleeWorlds.delete(oldest);
    }
    meleeWorlds.set(mapId, null);
    void loadHeadlessMap(mapId).then((map) => {
      if (map && meleeWorlds.has(mapId)) {
        meleeWorlds.set(mapId, map.world);
      }
    });
  }
  const world = meleeWorlds.get(mapId);
  return world ? (from, to) => world.segmentIntersectsGeometry(from, to) : undefined;
}

function broadcastAttack(mapId: string, playerId: string, kind: AttackKind): void {
  const payload = {
    type: 'attack',
    mapId,
    playerId,
    kind,
    serverTimeMs: Date.now(),
  } as const;

  for (const client of clients.values()) {
    if (!client.joined || client.mapId !== mapId) {
      continue;
    }
    sendWs(client.ws, payload);
  }
}

function sendWs(ws: WebSocket, payload: unknown): void {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(JSON.stringify(payload));
}

async function loadLeaderboardStore(): Promise<void> {
  try {
    const raw = await fs.readFile(LEADERBOARD_FILE, 'utf8');
    const parsed = JSON.parse(raw) as LeaderboardStore;
    if (!isObject(parsed)) {
      leaderboardStore = {};
      return;
    }

    const nextStore: LeaderboardStore = {};
    for (const [mapId, rawEntries] of Object.entries(parsed)) {
      if (!Array.isArray(rawEntries) || !parseMapId(mapId)) {
        continue;
      }
      const entries: LeaderboardEntry[] = [];
      for (const item of rawEntries) {
        if (!isObject(item)) {
          continue;
        }
        const name = parseName(item.name);
        const timeMs = parseInteger(item.timeMs, 500, 3_600_000);
        const model = parseModel(item.model);
        if (!name || timeMs === null || !model) {
          continue;
        }

        entries.push({
          id: typeof item.id === 'string' ? item.id : crypto.randomUUID(),
          mapId,
          name,
          timeMs,
          model,
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        });
      }

      entries.sort((a, b) => a.timeMs - b.timeMs || a.createdAt.localeCompare(b.createdAt));
      nextStore[mapId] = entries.slice(0, 100);
    }

    leaderboardStore = nextStore;
  } catch {
    leaderboardStore = {};
  }
}

function queueLeaderboardPersist(): void {
  persistQueue = persistQueue
    .then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const data = `${JSON.stringify(leaderboardStore, null, 2)}\n`;
      await fs.writeFile(LEADERBOARD_FILE, data, 'utf8');
    })
    .catch((error) => {
      // eslint-disable-next-line no-console
      console.error('[Leaderboard] Persist error:', error);
    });
}

async function bootstrap(): Promise<void> {
  await loadLeaderboardStore();

  server.listen(PORT, HOST, () => {
    // eslint-disable-next-line no-console
    console.log(`[WebStrafe server] listening on http://${HOST}:${PORT}`);
    // eslint-disable-next-line no-console
    console.log(`[WebStrafe server] mode=${DEV_MODE ? 'dev' : 'production'}`);
  });
}

void bootstrap().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});

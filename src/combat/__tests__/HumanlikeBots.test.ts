import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { CollisionWorld } from '../../world/CollisionWorld';
import { createMovementTestScene } from '../../movement/MovementTestScene';
import { BOT_ARCHETYPES, botArchetypeFor, type BotArchetype } from '../BotArchetypes';
import { BotAim } from '../BotAim';
import { BotController } from '../BotController';
import { BOT_HEARING_RANGE, BotTargetMemory, wrapBotAngle, type BotTargetCandidate } from '../BotPerception';
import { BOT_DAMAGE_SCALE, BOT_WEAPON } from '../BotSpawn';
import { CombatArena } from '../CombatArena';
import { createSeededRandom } from '../Inaccuracy';

const dt = 1 / 60;
const ids = Object.keys(BOT_ARCHETYPES) as BotArchetype[];
const seeds = Array.from({ length: 20 }, (_, i) => i + 1);

function flatWorld(): CollisionWorld {
  const floor = new Mesh(new BoxGeometry(240, 1, 240), new MeshBasicMaterial());
  floor.position.y = -0.5;
  const world = new CollisionWorld();
  world.setCollisionFromRoot(new Group().add(floor));
  return world;
}

/** A bot at the origin that has already met `target`, then lost sight of it for a second. */
function alertBot(id: BotArchetype, seed: number, world: CollisionWorld, target: Vector3): BotController {
  const bot = new BotController(new Vector3(0, 0.04, 0), 0, BOT_ARCHETYPES[id], createSeededRandom(seed));
  for (let i = 0; i < 120; i += 1) bot.tick(dt, world, { targetId: 'human', targetFeet: target, targetVisible: true });
  for (let i = 0; i < 60; i += 1) bot.tick(dt, world, { targetId: 'human', targetFeet: target, targetVisible: false });
  return bot;
}

describe.each(ids)('%s bot', (id) => {
  const params = BOT_ARCHETYPES[id];

  it('needs a human reaction time to answer a target coming into view', () => {
    const world = flatWorld();
    const old = new Vector3(0, 0.04, -25);
    const delays = new Set<number>();
    for (const seed of seeds) {
      const seen = alertBot(id, seed, world, old);
      const blind = alertBot(id, seed, world, old);
      const appeared = new Vector3(12, 0.04, -25);
      let answered = 0;
      let fired = 0;
      for (let tick = 1; tick <= 120 && !(answered && fired); tick += 1) {
        seen.tick(dt, world, { targetId: 'human', targetFeet: appeared, targetVisible: true });
        blind.tick(dt, world, { targetId: 'human', targetFeet: old, targetVisible: false });
        if (!answered && wrapBotAngle(blind.getYawRad() - seen.getYawRad()) > 0.02) answered = tick * dt;
        if (!fired && seen.wantsToFire()) fired = tick * dt;
      }
      expect(answered).toBeGreaterThanOrEqual(0.15);
      expect(answered).toBeLessThan(0.65);
      if (fired) expect(fired).toBeGreaterThanOrEqual(params.reactionDelaySec - dt);
      delays.add(Math.round(answered * 60));
    }
    expect(delays.size).toBeGreaterThan(4);
    world.clear();
  });

  it('swings the view like a hand, never snapping', () => {
    const world = flatWorld();
    for (const seed of seeds) {
      const bot = alertBot(id, seed, world, new Vector3(0, 0.04, -25));
      const target = new Vector3(20, 0.04, -20);
      let yaw = bot.getYawRad();
      let speed = 0;
      for (let tick = 0; tick < 60; tick += 1) {
        bot.tick(dt, world, { targetId: 'human', targetFeet: target, targetVisible: true });
        const next = wrapBotAngle(bot.getYawRad() - yaw) / dt;
        yaw = bot.getYawRad();
        expect(Math.abs(next)).toBeLessThan(params.turnRateRadPerSec + 0.3);
        // A whole flick in one or two frames would need far more than this.
        expect(Math.abs(next - speed)).toBeLessThan(3);
        speed = next;
      }
    }
    world.clear();
  });

  it('overshoots some flicks and corrects them', () => {
    let overshoots = 0;
    for (const seed of seeds) {
      const aim = new BotAim(params, createSeededRandom(seed));
      let yaw = 0;
      let furthest = 0;
      for (let tick = 0; tick < 90; tick += 1) {
        aim.step(dt, yaw, 0, 0.8 - yaw, 0);
        yaw += aim.yawDelta;
        furthest = Math.max(furthest, yaw);
      }
      if (furthest > 0.81) overshoots += 1;
      expect(Math.abs(yaw - 0.8)).toBeLessThan(0.01);
    }
    expect(overshoots).toBeGreaterThan(2);
    expect(overshoots).toBeLessThan(18);
  });

  it('goes to the corner it last saw you at, looks around, then gives up', () => {
    const world = flatWorld();
    const bot = new BotController(new Vector3(0, 0.04, 0), 0, params, createSeededRandom(3));
    const memory = new BotTargetMemory(params.memorySec, createSeededRandom(4));
    const human: BotTargetCandidate = { id: 'human', feet: new Vector3(0, 0.04, -16), alive: true };
    const corner = human.feet.clone();
    let hidden = false;
    let nearest = Infinity;
    let looked = 0;
    let gaveUp = false;
    for (let tick = 0; tick < 60 * 18; tick += 1) {
      if (tick === 120) {
        hidden = true;
        // Silent from here on, so the bot has no way to know.
        human.feet = new Vector3(40, 0.04, 30);
      }
      const perception = memory.observe({
        observer: bot.getCameraPosition(), yawRad: bot.getYawRad(), dtSec: dt, candidates: [human],
        hasLineOfSight: () => !hidden,
      });
      bot.tick(dt, world, perception);
      if (!hidden) continue;
      expect(bot.wantsToFire()).toBe(false);
      const distance = Math.hypot(bot.getFeet().x - corner.x, bot.getFeet().z - corner.z);
      nearest = Math.min(nearest, distance);
      if (distance < 2) looked = Math.max(looked, Math.abs(wrapBotAngle(bot.getYawRad())));
      gaveUp ||= perception.targetFeet === null;
    }
    expect(nearest).toBeLessThan(2);
    expect(looked).toBeGreaterThan(0.3);
    expect(gaveUp).toBe(true);
    world.clear();
  });
});

describe('bot hearing', () => {
  const behind = new Vector3(0, 0, 10);
  const listen = (memory: BotTargetMemory, candidate: Partial<BotTargetCandidate>, canAcquire = true) => memory.observe({
    observer: new Vector3(), yawRad: 0, dtSec: dt,
    candidates: [{ id: 'human', feet: behind, alive: true, ...candidate }],
    hasLineOfSight: () => true, canAcquire: () => canAcquire,
  });

  it('places running steps roughly and never marks them as seen', () => {
    for (const seed of seeds) {
      const heard = listen(new BotTargetMemory(10, createSeededRandom(seed)), { velocity: [5, 0, 0] });
      expect(heard.targetVisible).toBe(false);
      const error = heard.targetFeet!.distanceTo(behind);
      expect(error).toBeGreaterThan(0.01);
      expect(error).toBeLessThan(8);
    }
  });

  it('misses slow, airborne and distant movement', () => {
    const silent: Partial<BotTargetCandidate>[] = [
      {}, { velocity: [1.5, 0, 0] }, { velocity: [5, 4, 0] },
      { velocity: [5, 0, 0], feet: new Vector3(0, 0, BOT_HEARING_RANGE + 1) },
    ];
    for (const candidate of silent) expect(listen(new BotTargetMemory(), candidate).targetFeet).toBeNull();
  });

  it('still waits for the encounter gate before engaging someone it only heard', () => {
    const memory = new BotTargetMemory();
    listen(memory, { velocity: [5, 0, 0] }, false);
    const ahead = { feet: new Vector3(0, 0, -10) };
    expect(listen(memory, ahead, false).targetVisible).toBe(false);
    expect(listen(memory, ahead, true).targetVisible).toBe(true);
  });
});

describe('bot duels', () => {
  it('deals one of each archetype to a room of three', () => {
    expect(new Set([0, 1, 2].map(botArchetypeFor)).size).toBe(3);
    expect(botArchetypeFor(3)).toBe(botArchetypeFor(0));
  });

  it.each([['entry', 'anchor'], ['anchor', 'flanker'], ['flanker', 'entry']] as const)(
    '%s against %s fights for a minute without breaking', (a, b) => {
      const { root } = createMovementTestScene();
      const world = new CollisionWorld();
      world.setCollisionFromRoot(root);
      const arena = new CombatArena();
      const spawns = [new Vector3(7, 0.1, 54), new Vector3(-7, 0.1, 30)];
      const bots = [a, b].map((id, i) => {
        const random = createSeededRandom(i + 11);
        const bot = {
          id: `bot:${i}`, yaw: i === 0 ? 0 : 180, spawn: spawns[i], shots: 0,
          memory: new BotTargetMemory(BOT_ARCHETYPES[id].memorySec, random),
          controller: new BotController(spawns[i], i === 0 ? 0 : 180, BOT_ARCHETYPES[id], random),
        };
        arena.addPlayer(bot.id, 'map', BOT_WEAPON, BOT_DAMAGE_SCALE);
        return bot;
      });
      let hits = 0;
      for (let tick = 0; tick < 60 * 60; tick += 1) {
        const now = 10_000 + tick * dt * 1000;
        arena.tickWeapons(now);
        for (const event of arena.tickRespawns(now, (id) => bots.find((bot) => bot.id === id)!.spawn.toArray())) {
          const bot = bots.find((each) => each.id === event.playerId)!;
          bot.controller.respawn(bot.spawn, bot.yaw);
          bot.memory.clear();
        }
        bots.forEach((bot, i) => {
          if (!arena.isAlive(bot.id)) return;
          const foe = bots[1 - i];
          const eye = bot.controller.getCameraPosition();
          bot.controller.tick(dt, world, bot.memory.observe({
            observer: eye, yawRad: bot.controller.getYawRad(), dtSec: dt,
            candidates: [{
              id: foe.id, feet: foe.controller.getFeet(), alive: arena.isAlive(foe.id),
              velocity: foe.controller.getVelocity().toArray(),
            }],
            hasLineOfSight: (feet) => !world.segmentIntersectsGeometry(eye, feet.clone().add(new Vector3(0, 1.2, 0))),
          }));
          const feet = bot.controller.getFeet();
          const forward = bot.controller.getForwardVector();
          expect([...feet.toArray(), ...forward.toArray()].every(Number.isFinite)).toBe(true);
          expect(feet.length()).toBeLessThan(200);
          expect(bot.controller.hasFallenOff()).toBe(false);
          arena.setPosition(bot.id, feet.toArray(), 'map', now);
          if (!bot.controller.wantsToFire()) return;
          const origin = bot.controller.getCameraPosition();
          const outcome = arena.handleFire(
            bot.id, origin.toArray(), forward.toArray(), now, world.raycastGeometry(origin, forward, 200)?.distance,
          );
          if (outcome.fired) {
            bot.controller.onShotFired();
            bot.shots += 1;
            if (outcome.hit) hits += 1;
          }
          if ((arena.getAmmo(bot.id) ?? 1) <= 0) arena.reload(bot.id, now);
        });
      }
      expect(bots[0].shots).toBeGreaterThan(2);
      expect(bots[1].shots).toBeGreaterThan(2);
      expect(hits).toBeGreaterThan(0);
      expect(hits).toBeLessThan(bots[0].shots + bots[1].shots);
      world.clear();
    }, 30_000);
});

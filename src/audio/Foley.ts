import { vary, type Vec3Like } from './audioMath';
import { getAudioEngine, type AudioEngine, type SfxName, type SoundHandle } from './AudioEngine';

interface FoleySound {
  /** file in public/audio/foley and its level, which also evens out the takes */
  takes: ReadonlyArray<readonly [file: string, volume: number]>;
  pitchSpread: number;
  gainSpread?: number;
  /** skips a quiet lead-in, seconds */
  offset?: number;
  refDistance?: number;
  rolloff?: number;
  /** procedural stand-in until the recording has been decoded */
  fallback?: SfxName;
}

/** recorded CC0 one-shots, sources and authors are in public/audio/foley/sources.json */
export const FOLEY = {
  gunThump: { takes: [['awp_thump', 0.7]], pitchSpread: 0.03 },
  valleyTail: { takes: [['awp_tail', 0.3]], pitchSpread: 0.04, refDistance: 40, rolloff: 0.7 },
  boltUp: { takes: [['awp_bolt_up', 0.5]], pitchSpread: 0.03, fallback: 'awpBoltUp' },
  boltBack: { takes: [['awp_bolt_back', 0.55]], pitchSpread: 0.03, fallback: 'awpBoltBack' },
  boltForward: { takes: [['awp_bolt_forward', 0.55]], pitchSpread: 0.03, fallback: 'awpBoltForward' },
  boltDown: { takes: [['awp_bolt_down', 0.55]], pitchSpread: 0.03, fallback: 'awpBoltDown' },
  slideBack: { takes: [['deagle_slide_back', 0.9]], pitchSpread: 0.03, fallback: 'deagleSlideRack' },
  slideForward: { takes: [['deagle_slide_forward', 0.7]], pitchSpread: 0.03, fallback: 'deagleSlideRelease' },
  dryFire: { takes: [['dry_fire', 0.9]], pitchSpread: 0.04, fallback: 'dryFire' },
  gunDraw: { takes: [['gun_draw', 0.8]], pitchSpread: 0.05, fallback: 'weaponDraw' },
  scopeIn: { takes: [['scope_in', 1.4]], pitchSpread: 0.03, fallback: 'scopeZoom' },
  hitTick: { takes: [['hit_tick', 0.35]], pitchSpread: 0.04, fallback: 'hitmarker' },
  headshotDink: { takes: [['headshot_dink', 0.6]], pitchSpread: 0.02, fallback: 'headshot' },
  killConfirm: { takes: [['kill_confirm', 0.5]], pitchSpread: 0.01, fallback: 'killConfirm' },
  footstep: {
    takes: [['step_stone_1', 0.6], ['step_stone_2', 0.4], ['step_stone_3', 0.45], ['step_stone_4', 0.52]],
    pitchSpread: 0.08,
    gainSpread: 0.15,
    fallback: 'footstep',
  },
  jump: { takes: [['jump', 0.2]], pitchSpread: 0.06, gainSpread: 0.1, offset: 0.07, fallback: 'jump' },
  land: { takes: [['land_stone_1', 0.45], ['land_stone_2', 0.95]], pitchSpread: 0.06, gainSpread: 0.08, fallback: 'land' },
  brass: {
    takes: [['brass_1', 0.3], ['brass_2', 0.18], ['brass_3', 0.23]],
    pitchSpread: 0.08,
    gainSpread: 0.15,
    refDistance: 2.5,
    rolloff: 1.2,
  },
} as const satisfies Record<string, FoleySound>;

export type FoleyName = keyof typeof FOLEY;

export interface FoleyOptions {
  volume?: number;
  pitch?: number;
  /** 0..1, how hard a step or landing is */
  intensity?: number;
  /** recipe variant of the procedural stand-in */
  variant?: number;
  delay?: number;
  position?: Vec3Like;
}

/**
 * Plays the recordings in FOLEY with a little random pitch and level, never the
 * same take twice in a row. Before a recording is decoded the procedural sound
 * plays instead, and before audio is unlocked everything is silent.
 */
export class FoleyPlayer {
  private readonly lastTake = new Map<FoleyName, number>();

  constructor(
    private readonly engine: AudioEngine = getAudioEngine(),
    private readonly random: () => number = Math.random,
  ) {}

  public preload(): void {
    for (const { takes } of Object.values(FOLEY)) {
      for (const [file] of takes) void this.engine.loadSample(foleyUrl(file));
    }
  }

  public play(name: FoleyName, options: FoleyOptions = {}): SoundHandle | null {
    const sound: FoleySound = FOLEY[name];
    const { volume = 1, pitch = 1, intensity = 1, delay, variant, position } = options;
    const [file, level] = sound.takes[this.nextTake(name, sound.takes.length)];
    const url = foleyUrl(file);
    if (!this.engine.getSample(url)) {
      void this.engine.loadSample(url);
      if (!sound.fallback) return null;
      const synth = { volume, pitch, intensity, delay, variant };
      return position ? this.engine.playAt(sound.fallback, position, synth) : this.engine.play(sound.fallback, synth);
    }
    return this.engine.playSample(url, {
      volume: vary(level * volume * (0.25 + 0.75 * intensity), sound.gainSpread ?? 0, this.random),
      playbackRate: vary(pitch, sound.pitchSpread, this.random),
      delay,
      position,
      offset: sound.offset,
      refDistance: sound.refDistance,
      rolloff: sound.rolloff,
    });
  }

  private nextTake(name: FoleyName, count: number): number {
    if (count === 1) return 0;
    const last = this.lastTake.get(name);
    // skipping over the last take keeps the others equally likely
    let take = Math.floor(this.random() * (last === undefined ? count : count - 1));
    if (last !== undefined && take >= last) take += 1;
    this.lastTake.set(name, take);
    return take;
  }
}

export function foleyUrl(file: string): string {
  return `/audio/foley/${file}.mp3`;
}

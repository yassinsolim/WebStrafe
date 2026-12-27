import type { FirearmId as GunId } from '../combat/FirearmTiming';
import type { HitmarkerKind } from '../ui/HitmarkerFeedback';
import { vary, type Vec3Like } from './audioMath';
import { getAudioEngine, type AudioEngine, type SoundHandle } from './AudioEngine';
import { FoleyPlayer, type FoleyName } from './Foley';

export type GunAudioStatus = 'running' | 'suspended' | 'unavailable' | 'error';

interface ReloadCue {
  offsetMs: number;
  sampleStartSec: number;
  durationMs: number;
  volume: number;
}

interface ShotSample {
  url: string;
  volume: number;
  /** low end under the crack, volume and pitch on top of the foley's own */
  thump: { volume: number; pitch: number };
}

const SHOT_SAMPLES: Record<GunId, ShotSample> = {
  deagle: { url: '/audio/deagle_shot.mp3', volume: 0.52, thump: { volume: 0.5, pitch: 1.3 } },
  awp: { url: '/audio/awp_shot.mp3', volume: 0.62, thump: { volume: 1, pitch: 1 } },
};

/** the cues peak when the magazine leaves and seats in the viewmodel reload clips */
const RELOAD_SAMPLES: Record<GunId, { url: string; cues: readonly ReloadCue[] }> = {
  deagle: {
    url: '/audio/deagle_reload.mp3',
    cues: [
      { offsetMs: 360, sampleStartSec: 0, durationMs: 230, volume: 0.3 },
      { offsetMs: 430, sampleStartSec: 0.5, durationMs: 380, volume: 0.32 },
      { offsetMs: 1980, sampleStartSec: 1.05, durationMs: 190, volume: 0.45 },
      { offsetMs: 2120, sampleStartSec: 1.24, durationMs: 260, volume: 0.34 },
    ],
  },
  awp: {
    url: '/audio/awp_reload.mp3',
    cues: [
      { offsetMs: 400, sampleStartSec: 0, durationMs: 220, volume: 0.36 },
      { offsetMs: 500, sampleStartSec: 0.55, durationMs: 380, volume: 0.38 },
      { offsetMs: 1780, sampleStartSec: 1.25, durationMs: 350, volume: 0.36 },
      { offsetMs: 2030, sampleStartSec: 1.6, durationMs: 380, volume: 0.4 },
    ],
  },
};

/** bolt cycle after an awp shot, in step with the bolt in the viewmodel's fire clip */
export const AWP_BOLT_CYCLE: ReadonlyArray<{ sound: FoleyName; delaySec: number }> = [
  { sound: 'boltUp', delaySec: 0.45 },
  { sound: 'boltBack', delaySec: 0.51 },
  { sound: 'boltForward', delaySec: 0.77 },
  { sound: 'boltDown', delaySec: 0.87 },
];

const REMOTE_SHOT_REF_DISTANCE = 14;
const REMOTE_SHOT_ROLLOFF = 0.9;

const CONFIRM_SOUND: Record<HitmarkerKind, FoleyName> = {
  normal: 'hitTick',
  headshot: 'headshotDink',
  kill: 'killConfirm',
};

/**
 * Firearm audio: the CC0 shot/reload recordings (see public/audio/README.md)
 * decoded into the shared engine, layered with a low thump and, for the awp, a
 * valley tail, plus the bolt, dry fire and hit confirms from Foley.ts. Local
 * shots are 2d, remote shots are positional.
 */
export class GunAudio {
  private readonly mechanicalCues = new Set<SoundHandle>();
  private preloaded = false;

  constructor(
    private readonly engine: AudioEngine = getAudioEngine(),
    private readonly foley: FoleyPlayer = new FoleyPlayer(engine),
  ) {}

  public async resume(): Promise<GunAudioStatus> {
    const status = await this.engine.resume();
    this.preload();
    return status;
  }

  /** starts fetching and decoding the recordings */
  public preload(): void {
    if (this.preloaded) {
      return;
    }
    this.preloaded = true;
    for (const sample of Object.values(SHOT_SAMPLES)) {
      void this.engine.loadSample(sample.url);
    }
    for (const sample of Object.values(RELOAD_SAMPLES)) {
      void this.engine.loadSample(sample.url);
    }
    this.foley.preload();
  }

  /** local player's shot, non-positional */
  public shot(weaponId: GunId): void {
    this.preload();
    const sample = SHOT_SAMPLES[weaponId];
    this.engine.playSample(sample.url, {
      volume: sample.volume,
      playbackRate: vary(1, 0.015, Math.random),
    });
    this.foley.play('gunThump', sample.thump);
    if (weaponId === 'awp') {
      this.foley.play('valleyTail');
      this.scheduleBoltCycle();
    }
  }

  /** someone else's shot, placed in the world */
  public shotAt(weaponId: GunId, position: Vec3Like): void {
    this.preload();
    const sample = SHOT_SAMPLES[weaponId];
    this.engine.playSample(sample.url, {
      volume: sample.volume,
      position,
      refDistance: REMOTE_SHOT_REF_DISTANCE,
      rolloff: REMOTE_SHOT_ROLLOFF,
      playbackRate: vary(1, 0.02, Math.random),
    });
    this.foley.play('gunThump', { ...sample.thump, position });
    if (weaponId === 'awp') this.foley.play('valleyTail', { position });
  }

  public reload(weaponId: GunId): void {
    this.stopReload();
    this.preload();
    const config = RELOAD_SAMPLES[weaponId];
    for (const cue of config.cues) {
      const handle = this.engine.playSample(config.url, {
        delay: cue.offsetMs / 1000,
        offset: cue.sampleStartSec,
        duration: cue.durationMs / 1000,
        volume: cue.volume,
        fadeIn: 0.004,
        fadeOut: 0.03,
      });
      if (handle) {
        this.mechanicalCues.add(handle);
      }
    }
  }

  /** cancels pending reload and bolt cues, e.g. on weapon switch */
  public stopReload(): void {
    for (const handle of this.mechanicalCues) {
      handle.stop(0.02);
    }
    this.mechanicalCues.clear();
  }

  public confirm(kind: HitmarkerKind): void {
    this.foley.play(CONFIRM_SOUND[kind]);
  }

  /** trigger pulled on an empty or reloading gun */
  public dryFire(): void {
    this.foley.play('dryFire');
  }

  public dispose(): void {
    this.stopReload();
  }

  private scheduleBoltCycle(): void {
    for (const step of AWP_BOLT_CYCLE) {
      const handle = this.foley.play(step.sound, { delay: step.delaySec });
      if (handle) {
        this.mechanicalCues.add(handle);
      }
    }
  }
}

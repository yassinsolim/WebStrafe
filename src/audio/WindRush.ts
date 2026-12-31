import { clamp } from './audioMath';
import { getAudioEngine, type AudioEngine } from './AudioEngine';
import { foleyUrl } from './Foley';

const WIND_URL = foleyUrl('wind_loop');
/** the recording's tail is crossfaded into its head, so these two points sound the same */
const LOOP_START_SEC = 0.25;
const LOOP_END_SEC = 6.25;

const UNITS_PER_METER = 1 / 0.0254;
const WIND_START_UPS = 500;
const WIND_FULL_UPS = 2000;
const GROUND_LEVEL = 0.45;
const SMOOTHING_SEC = 0.12;

export interface WindTone {
  gain: number;
  /** the rush loses its rumble and gets sharper with speed */
  highpassHz: number;
  playbackRate: number;
}

/** air rushing past the ears at this speed (m/s), silent up to 500 u/s and still rising past 2000 */
export function windTone(speedMps: number, grounded: boolean): WindTone {
  const ups = Number.isFinite(speedMps) ? speedMps * UNITS_PER_METER : 0;
  const amount = clamp((ups - WIND_START_UPS) / (WIND_FULL_UPS - WIND_START_UPS), 0, 1.4);
  return {
    gain: 0.42 * amount ** 1.3 * (grounded ? GROUND_LEVEL : 1),
    highpassHz: 60 + 440 * amount,
    playbackRate: 0.9 + 0.25 * amount,
  };
}

/** one looping wind recording that follows the player's airspeed */
export class WindRush {
  private voice: { source: AudioBufferSourceNode; highpass: BiquadFilterNode; level: GainNode } | null = null;
  private silent = true;

  constructor(private readonly engine: AudioEngine = getAudioEngine()) {}

  public preload(): void {
    void this.engine.loadSample(WIND_URL);
  }

  /** once per frame, with speed 0 whenever the player isn't moving through the map */
  public update(speedMps: number, grounded: boolean): void {
    const tone = windTone(speedMps, grounded);
    if (tone.gain === 0 && this.silent) return;
    const context = this.engine.getContext();
    if (!context || context.state !== 'running') return;
    this.voice ??= this.start(context);
    if (!this.voice) return;
    this.silent = tone.gain === 0;
    const now = context.currentTime;
    this.voice.level.gain.setTargetAtTime(tone.gain, now, SMOOTHING_SEC);
    this.voice.highpass.frequency.setTargetAtTime(tone.highpassHz, now, SMOOTHING_SEC);
    this.voice.source.playbackRate.setTargetAtTime(tone.playbackRate, now, SMOOTHING_SEC);
  }

  public dispose(): void {
    this.voice?.source.stop();
    this.voice?.level.disconnect();
    this.voice = null;
    this.silent = true;
  }

  private start(context: AudioContext): WindRush['voice'] {
    const buffer = this.engine.getSample(WIND_URL);
    const bus = this.engine.getBus('effects');
    if (!buffer || !bus) {
      this.preload();
      return null;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = LOOP_START_SEC;
    source.loopEnd = LOOP_END_SEC;
    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    const level = context.createGain();
    level.gain.value = 0;
    source.connect(highpass).connect(level).connect(bus);
    source.start(0, LOOP_START_SEC);
    return { source, highpass, level };
  }
}

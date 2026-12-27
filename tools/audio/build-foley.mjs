// Builds public/audio/foley from CC0 field recordings on Freesound.
// Usage: node tools/audio/build-foley.mjs [cache-dir]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cache = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'webstrafe-foley'));
const output = path.join(root, 'public/audio/foley');
const sampleRate = 44100;
const license = 'https://creativecommons.org/publicdomain/zero/1.0/';
const sources = [
  { id: 251401, owner: 1661766, author: 'felix.blume', title: 'Dynamite explosion in the mountain' },
  { id: 353244, owner: 2454147, author: 'tubbers', title: 'GUN SHOTS (FS).mp3' },
  { id: 370345, owner: 2558531, author: 'Zott820', title: 'Mosin Nagant Bolt Action Cycle' },
  { id: 490309, owner: 9250976, author: 'Nox_Sound', title: 'Foley_Ammo_Bullet_Shell_Concrete_Drop_Sequence_Mono.wav' },
  { id: 442560, owner: 3207383, author: 'nikkolaus', title: 'Sig Sauer P229 Handgun slide rack.wav' },
  { id: 842748, owner: 71257, author: 'qubodup', title: 'Glock 17 Trigger Pull' },
  { id: 377145, owner: 932959, author: 'nioczkus', title: 'Pistol Draw Unholster' },
  { id: 690300, owner: 13580458, author: 'Ralph0o7', title: 'Flashlight Switch Click' },
  { id: 521590, owner: 9395330, author: 'Fission9', title: 'Hiking Boot Footsteps on Stone' },
  { id: 554738, owner: 456862, author: 'dynamique', title: 'jumps on floor.wav' },
  { id: 170502, owner: 1480854, author: 'SpliceSound', title: 'Footsteps, Tile, Male Sneakers, Scuffs.wav' },
  { id: 20108, owner: 57789, author: 'cognito perceptu', title: 'air over mic.wav' },
  { id: 386130, owner: 1655965, author: 'ldezem', title: 'Anvil - Lokomo 125 kg - Hammer on 6mm steel 1 time short' },
  { id: 530437, owner: 9818404, author: 'Noted451', title: 'Small wood Block.wav' },
  { id: 685111, owner: 13673198, author: 'tonmayster', title: 'desk bell center.mp3' },
];

// One-shots: `start` is a point at or shortly before the event in the source; the
// cut is moved to 2 ms before the first sample within 20 dB of the clip's peak.
// `trim: false` keeps `start` as written.
const step = { sourceId: 521590, duration: 0.25, filters: 'highpass=f=60', peakDb: -6, fadeOut: 0.06, group: 'step' };
const clipSpecs = [
  { name: 'awp_thump', sourceId: 251401, start: 0, duration: 0.5, filters: 'highpass=f=28,lowpass=f=140,lowpass=f=140', fadeOut: 0.25 },
  { name: 'awp_tail', sourceId: 353244, start: 21.9, duration: 3.3, filters: 'highpass=f=90,lowpass=f=2800,afftdn=nr=14:nf=-60', fadeIn: 0.03, fadeOut: 2, trim: false },
  { name: 'awp_bolt_up', sourceId: 370345, start: 0.09, duration: 0.19, filters: 'highpass=f=80', fadeOut: 0.03 },
  { name: 'awp_bolt_back', sourceId: 370345, start: 0.37, duration: 0.235, filters: 'highpass=f=80', fadeOut: 0.03 },
  { name: 'awp_bolt_forward', sourceId: 370345, start: 0.853, duration: 0.165, filters: 'highpass=f=80', fadeOut: 0.03 },
  { name: 'awp_bolt_down', sourceId: 370345, start: 1.14, duration: 0.21, filters: 'highpass=f=80', fadeOut: 0.04 },
  { name: 'brass_1', sourceId: 490309, start: 0, duration: 0.8, filters: 'highpass=f=200', fadeOut: 0.15 },
  { name: 'brass_2', sourceId: 490309, start: 1.74, duration: 0.85, filters: 'highpass=f=200', fadeOut: 0.15 },
  { name: 'brass_3', sourceId: 490309, start: 3.22, duration: 0.7, filters: 'highpass=f=200', fadeOut: 0.15 },
  { name: 'deagle_slide_back', sourceId: 442560, start: 0.96, duration: 0.22, filters: 'highpass=f=100', fadeOut: 0.03 },
  { name: 'deagle_slide_forward', sourceId: 442560, start: 1.255, duration: 0.19, filters: 'highpass=f=100', fadeOut: 0.04 },
  { name: 'dry_fire', sourceId: 842748, start: 0, duration: 0.15, filters: 'highpass=f=100', fadeOut: 0.05 },
  { name: 'gun_draw', sourceId: 377145, start: 0.232, duration: 0.32, filters: 'highpass=f=100', fadeOut: 0.06 },
  { name: 'scope_in', sourceId: 690300, start: 0, duration: 0.1, filters: 'highpass=f=150', fadeOut: 0.02 },
  { ...step, name: 'step_stone_1', start: 0.085 },
  { ...step, name: 'step_stone_2', start: 0.68 },
  { ...step, name: 'step_stone_3', start: 1.245 },
  { ...step, name: 'step_stone_4', start: 1.797 },
  { name: 'land_stone_1', sourceId: 554738, start: 11.2, duration: 0.45, filters: 'highpass=f=35', fadeOut: 0.15 },
  { name: 'land_stone_2', sourceId: 554738, start: 13.7, duration: 0.45, filters: 'highpass=f=35', fadeOut: 0.15 },
  { name: 'jump', sourceId: 170502, start: 5.18, duration: 0.26, filters: 'highpass=f=120,lowpass=f=10000', fadeOut: 0.09 },
  { name: 'headshot_dink', sourceId: 386130, start: 0, duration: 0.4, filters: 'highpass=f=1800,highpass=f=1800,lowpass=f=7500', fadeOut: 0.22 },
  { name: 'hit_tick', sourceId: 530437, start: 8.144, duration: 0.06, filters: 'highpass=f=500', fadeOut: 0.02 },
  { name: 'kill_confirm', sourceId: 685111, start: 0.79, duration: 0.6, filters: 'highpass=f=300,lowpass=f=6000,lowpass=f=6000', fadeOut: 0.35 },
];
const wind = { name: 'wind_loop', sourceId: 20108, start: 4.4, loop: 6, cross: 0.5, pad: 0.25, filters: 'highpass=f=60', rmsDb: -12.6 };

const decoded = new Map();
function decode(file, filters = 'anull') {
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-af', filters, '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
  return Float32Array.from({ length: pcm.length / 4 }, (_, index) => pcm.readFloatLE(index * 4));
}

function sourceSamples(spec) {
  const key = `${spec.sourceId}:${spec.filters}`;
  if (!decoded.has(key)) decoded.set(key, decode(path.join(cache, `${spec.sourceId}.mp3`), spec.filters));
  return decoded.get(key);
}

const db = value => 20 * Math.log10(value);
const amplitude = value => 10 ** (value / 20);

function peakOf(samples) {
  let peak = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) throw new Error('Non-finite audio sample');
    peak = Math.max(peak, Math.abs(sample));
  }
  return peak;
}

function rmsOf(samples) {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length);
}

// Loudest 100 ms, used to level-match the footsteps.
function loudness(samples) {
  const window = Math.min(samples.length, Math.round(sampleRate * 0.1));
  let energy = 0;
  let best = 0;
  for (let index = 0; index < samples.length; index += 1) {
    energy += samples[index] ** 2;
    if (index >= window) energy -= samples[index - window] ** 2;
    best = Math.max(best, energy);
  }
  return Math.sqrt(best / window);
}

function onset(samples) {
  const threshold = peakOf(samples) / 10;
  return samples.findIndex(sample => Math.abs(sample) >= threshold);
}

function cut(spec) {
  const samples = sourceSamples(spec);
  const length = Math.round(spec.duration * sampleRate);
  let start = Math.round(spec.start * sampleRate);
  if (spec.trim !== false) {
    const first = onset(samples.subarray(start, start + length));
    start += Math.max(0, first - Math.round(sampleRate * 0.002));
  }
  if (start + length > samples.length) throw new Error(`Cut past end of source: ${spec.name}`);
  const clip = samples.slice(start, start + length);
  const fadeIn = sampleRate * (spec.fadeIn ?? 0.001);
  const fadeOut = sampleRate * spec.fadeOut;
  for (let index = 0; index < length; index += 1) {
    const out = Math.min(1, (length - 1 - index) / fadeOut);
    clip[index] *= Math.min(1, index / fadeIn) * out * out;
  }
  if (peakOf(clip) < 1e-4) throw new Error(`Silent cut: ${spec.name}`);
  return { clip, start: start / sampleRate };
}

function encode(name, samples, gain, bitrate, source) {
  const pcm = Buffer.alloc(samples.length * 4);
  for (let index = 0; index < samples.length; index += 1) pcm.writeFloatLE(samples[index] * gain, index * 4);
  const file = path.join(output, `${name}.mp3`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', bitrate, '-metadata', `artist=${source.author}`, '-metadata', `license=${license}`, file], { input: pcm });
  return { file, samples: decode(file) };
}

function record(spec, start, result) {
  return {
    file: `public/audio/foley/${spec.name}.mp3`,
    sourceId: spec.sourceId,
    start: +start.toFixed(4),
    duration: +(result.samples.length / sampleRate).toFixed(4),
    filters: spec.filters,
    peak: +db(peakOf(result.samples)).toFixed(2),
    bytes: statSync(result.file).size,
    sha256: createHash('sha256').update(readFileSync(result.file)).digest('hex'),
  };
}

// Encodes, then corrects the gain for the MP3 overshoot. Encoder peaks do not scale
// exactly with gain on sharp transients, so the closest of a few passes is kept.
function renderOneShot(spec, clip, targetDb) {
  const source = sources.find(candidate => candidate.id === spec.sourceId);
  let gain = amplitude(targetDb) / peakOf(clip);
  let best;
  for (let pass = 0; pass < 8; pass += 1) {
    const result = encode(spec.name, clip, gain, '128k', source);
    const error = db(peakOf(result.samples)) - targetDb;
    if (!best || Math.abs(error) < Math.abs(best.error)) best = { gain, error };
    if (Math.abs(error) <= 0.3) break;
    gain *= amplitude(-error * 0.7);
  }
  const result = encode(spec.name, clip, best.gain, '128k', source);
  const peak = db(peakOf(result.samples));
  if (Math.abs(peak - targetDb) > 1) throw new Error(`Peak ${peak.toFixed(2)} dBFS, wanted ${targetDb}: ${spec.name}`);
  if (Math.abs(result.samples.length - clip.length) > sampleRate * 0.005) throw new Error(`Decoded length changed: ${spec.name}`);
  if (spec.trim !== false && onset(result.samples) > sampleRate * 0.01) throw new Error(`Late onset: ${spec.name}`);
  return result;
}

// Seamless body L: the head is an equal-power crossfade from the audio that follows the
// body into the body itself. The file is L's end + L + L's start, so looping
// pad..pad+loop stays click free whatever padding the decoder adds.
function renderWind(spec) {
  const samples = sourceSamples(spec);
  const [start, length, cross, pad] = [spec.start, spec.loop, spec.cross, spec.pad].map(seconds => Math.round(seconds * sampleRate));
  const body = samples.slice(start, start + length);
  for (let index = 0; index < cross; index += 1) {
    const angle = (index / cross) * (Math.PI / 2);
    body[index] = body[index] * Math.sin(angle) + samples[start + length + index] * Math.cos(angle);
  }
  const looped = new Float32Array(length + 2 * pad);
  looped.set(body.subarray(length - pad), 0);
  looped.set(body, pad);
  looped.set(body.subarray(0, pad), pad + length);
  // Soft-limit only the rare gust spikes above the knee so the RMS target fits under -1 dBFS.
  const gain = amplitude(spec.rmsDb) / rmsOf(body);
  const knee = amplitude(-6);
  const room = amplitude(-2) - knee;
  const limited = looped.map(sample => {
    const value = Math.abs(sample * gain);
    return value <= knee ? sample * gain : Math.sign(sample) * (knee + room * Math.tanh((value - knee) / room));
  });
  const result = encode(spec.name, limited, 1, '96k', sources.find(source => source.id === spec.sourceId));
  const out = result.samples;
  if (Math.abs(out.length - looped.length) > sampleRate * 0.005) throw new Error('Wind loop length changed');
  if (peakOf(out) >= 0.98) throw new Error(`Wind loop clips: ${db(peakOf(out)).toFixed(2)} dBFS`);
  const around = Math.round(sampleRate * 0.02);
  const head = out.subarray(pad - around, pad + around);
  const tail = out.subarray(pad + length - around, pad + length + around);
  const seamDb = db(rmsOf(head.map((sample, index) => sample - tail[index])) / rmsOf(head));
  if (seamDb > -12) throw new Error(`Wind loop seam mismatch: ${seamDb.toFixed(1)} dB`);
  const blocks = [];
  for (let at = pad; at + sampleRate / 2 <= pad + length; at += sampleRate / 2) blocks.push(db(rmsOf(out.subarray(at, at + sampleRate / 2))));
  const spread = Math.max(...blocks) - Math.min(...blocks);
  if (spread > 4) throw new Error(`Wind loop is not steady: ${spread.toFixed(1)} dB`);
  console.log(`wind_loop: RMS ${db(rmsOf(out)).toFixed(1)} dBFS, 0.5 s spread ${spread.toFixed(1)} dB, seam difference ${seamDb.toFixed(1)} dB`);
  return { ...record(spec, spec.start, result), loopStart: spec.pad, loopEnd: spec.pad + spec.loop };
}

async function download(url, file) {
  if (existsSync(file)) return;
  for (let attempt = 1; ; attempt += 1) {
    await sleep(1200 * attempt);
    const response = await fetch(url);
    if (response.ok) {
      writeFileSync(file, Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (response.status !== 429 || attempt === 5) throw new Error(`${url}: ${response.status}`);
  }
}

mkdirSync(cache, { recursive: true });
mkdirSync(output, { recursive: true });
const provenance = [];
for (const source of sources) {
  const sourceUrl = `https://freesound.org/people/${encodeURIComponent(source.author)}/sounds/${source.id}/`;
  const pageFile = path.join(cache, `${source.id}-source.html`);
  await download(sourceUrl, pageFile);
  if (!readFileSync(pageFile, 'utf8').includes('creativecommons.org/publicdomain/zero/1.0/')) throw new Error(`CC0 not verified: ${sourceUrl}`);
  const preview = `https://cdn.freesound.org/previews/${Math.floor(source.id / 1000)}/${source.id}_${source.owner}-hq.mp3`;
  const file = path.join(cache, `${source.id}.mp3`);
  await download(preview, file);
  provenance.push({ ...source, sourceUrl, preview, license, sha256: createHash('sha256').update(readFileSync(file)).digest('hex') });
}

const cuts = clipSpecs.map(spec => ({ spec, ...cut(spec) }));
// Footsteps: each gain sits halfway between peak matching and loudness matching, which
// keeps both the peaks (around -6 dBFS) and the loudest 100 ms within 1.5 dB.
const crestDb = clip => db(peakOf(clip) / loudness(clip));
const steps = cuts.filter(({ spec }) => spec.group === 'step');
const meanCrest = steps.reduce((sum, { clip }) => sum + crestDb(clip), 0) / steps.length;
const clips = [];
const stepLevels = [];
for (const { spec, clip, start } of cuts) {
  const target = spec.group === 'step' ? spec.peakDb + (crestDb(clip) - meanCrest) / 2 : spec.peakDb ?? -3;
  const result = renderOneShot(spec, clip, target);
  if (spec.group === 'step') stepLevels.push({ peak: db(peakOf(result.samples)), loud: db(loudness(result.samples)) });
  clips.push(record(spec, start, result));
}
const spreadOf = key => Math.max(...stepLevels.map(level => level[key])) - Math.min(...stepLevels.map(level => level[key]));
const [peakSpread, loudSpread] = [spreadOf('peak'), spreadOf('loud')];
console.log(`footsteps: peak spread ${peakSpread.toFixed(2)} dB, loudest 100 ms spread ${loudSpread.toFixed(2)} dB`);
if (Math.max(peakSpread, loudSpread) > 1.5) throw new Error('Footsteps are not level matched within 1.5 dB');
clips.push(renderWind(wind));

const totalBytes = clips.reduce((sum, clip) => sum + clip.bytes, 0);
const manifest = `${JSON.stringify({ license, sources: provenance, clips }, null, 2)}\n`;
writeFileSync(path.join(output, 'sources.json'), manifest);
if (totalBytes + Buffer.byteLength(manifest) > 1_000_000) throw new Error(`Foley folder too large: ${totalBytes} clip bytes`);
console.table(clips.map(({ file, duration, peak, bytes }) => ({ file: path.basename(file), duration, peak, bytes })));
console.log(`${clips.length} clips, ${totalBytes} bytes`);

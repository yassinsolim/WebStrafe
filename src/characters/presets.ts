import { SKIN_INFO } from './catalog';
import type { CharacterLook } from './look';

export interface LookPreset {
  id: string;
  name: string;
  look: CharacterLook;
}

type PresetLook = Pick<CharacterLook, 'skin' | 'primary' | 'secondary' | 'accent' | 'finish' | 'emblem'>;

const preset = (id: string, name: string, look: PresetLook): LookPreset => ({
  id,
  name,
  look: { helmet: 'edge', arms: 'edge', chest: 'edge', legs: 'edge', classItem: 'edge', ...look, tag: '', watch: true },
});

/** built-in starting points: each operator as painted, then field recolours */
export const BUILTIN_PRESETS: readonly LookPreset[] = [
  preset('drifter', 'Drifter', { skin: 'drifter', ...SKIN_INFO.drifter.native, finish: 'satin', emblem: 'none' }),
  preset('warden', 'Warden', { skin: 'warden', ...SKIN_INFO.warden.native, finish: 'satin', emblem: 'none' }),
  preset('coyote', 'Coyote', {
    skin: 'drifter', primary: '#7d6846', secondary: '#4b5138', accent: '#5a4a33', finish: 'satin', emblem: 'chevron',
  }),
  preset('charcoal', 'Charcoal', {
    skin: 'drifter', primary: '#33363a', secondary: '#232528', accent: '#2b2e33', finish: 'matte', emblem: 'triad',
  }),
  preset('dockhand', 'Dockhand', {
    skin: 'drifter', primary: '#5a4636', secondary: '#33363a', accent: '#2b3a52', finish: 'satin', emblem: 'none',
  }),
  preset('nightshift', 'Night Shift', {
    skin: 'warden', primary: '#232528', secondary: '#1e2023', accent: '#232528', finish: 'matte', emblem: 'reticle',
  }),
  preset('ranger', 'Ranger Green', {
    skin: 'warden', primary: '#4b5138', secondary: '#3b4030', accent: '#4b5138', finish: 'satin', emblem: 'chevron',
  }),
  preset('harbor', 'Harbor Watch', {
    skin: 'warden', primary: '#4a5563', secondary: '#26334a', accent: '#26334a', finish: 'satin', emblem: 'wave',
  }),
];

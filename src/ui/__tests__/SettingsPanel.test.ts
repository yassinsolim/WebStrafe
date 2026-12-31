import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPanel } from '../menu/SettingsPanel';
import { cloneSettings, defaultSettings } from '../SettingsStore';
import { FakeElement, asElement, stubFakeDom } from './fakeDom';

beforeEach(() => {
  stubFakeDom();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 720 }));
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const section = new FakeElement('section');
  const onChange = vi.fn();
  const panel = new SettingsPanel(asElement(section), cloneSettings(defaultSettings), { onChange });
  const field = (label: string) => {
    const found = section.descendants().find((node) => node.getAttribute('aria-label') === label);
    if (!found) throw new Error(`no field "${label}"`);
    return found;
  };
  return { section, onChange, panel, field };
}

describe('SettingsPanel', () => {
  it('keeps the current value when a number field is emptied', () => {
    const { panel, onChange, field } = setup();
    const number = field('World FOV value');
    const before = number.value;
    number.value = '';
    number.dispatchEvent(new Event('change'));
    expect(number.value).toBe(before);
    expect(onChange.mock.lastCall?.[0].worldFov).toBe(defaultSettings.worldFov);
    panel.dispose();
  });

  it('clears the error look of a rejected crosshair code once one is copied', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => undefined } });
    const { section, panel, field } = setup();
    field('Crosshair share code').value = 'nonsense';
    section.button('Apply').click();
    const status = section.descendants().find((node) => node.textContent === 'Not a WebStrafe code') as FakeElement;
    expect(status.classList.contains('is-error')).toBe(true);
    field('Copy crosshair code').click();
    await vi.waitFor(() => expect(status.textContent).toBe('Copied'));
    expect(status.classList.contains('is-error')).toBe(false);
    panel.dispose();
  });
});

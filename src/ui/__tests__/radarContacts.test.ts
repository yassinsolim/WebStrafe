import { describe, expect, it } from 'vitest';
import { CONTACT_FADE_MS, RadarContacts, type RadarTarget } from '../hud/radarContacts';

function target(id: string, x: number, alive = true): RadarTarget {
  return { id, position: [x, 0, 0], alive };
}

describe('RadarContacts', () => {
  it('never shows a player who was not seen', () => {
    const radar = new RadarContacts();
    const contacts = radar.update(0, [target('a', 4), target('b', 9)], (t) => t.id === 'a');
    expect([...contacts.keys()]).toEqual(['a']);
  });

  it('keeps a lost player at the last seen spot, then drops them', () => {
    const radar = new RadarContacts();
    radar.update(0, [target('a', 4)], () => true);
    expect(radar.update(500, [target('a', 30)], () => false).get('a')?.x).toBe(4);
    expect(radar.update(CONTACT_FADE_MS + 600, [target('a', 30)], () => false).size).toBe(0);
  });

  it('drops players who died or left', () => {
    const radar = new RadarContacts();
    radar.update(0, [target('a', 4), target('b', 9)], () => true);
    expect(radar.update(500, [target('a', 4, false)], () => true).size).toBe(0);
  });
});

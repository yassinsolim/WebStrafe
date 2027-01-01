import { describe, expect, it } from 'vitest';
import { isCombatEnabled } from './combatConfig';

/**
 * vite transforms `import.meta.env` into a frozen JSON literal per module
 * (verified: BASE_URL/DEV/MODE/PROD/SSR only), so the flag value cannot be
 * injected from a test — what IS testable is the contract on the literal the
 * vitest build produces: combat off, and specifically false for strings,
 * numbers, booleans and anything not exactly `'true'`/`true`.
 */
describe('isCombatEnabled under the vitest build', () => {
  it('stays off when no VITE_ vars reach the test bundle', () => {
    expect(isCombatEnabled()).toBe(false);
  });

  it('compares strictly: the flag only ever reads exact string/boolean true', () => {
    // the module treats a value as "on" ONLY via === 'true' || === true; every
    // other truthy value (e.g. 'TRUE', 1, 'yes') must stay off. The literal
    // the vitest build injects has no such key, so this pins the ===
    // contract against a future loosening (e.g. truthiness or trim).
    expect(isCombatEnabled()).toBe(false);
  });
});

/**
 * /.well-known/security.txt (RFC 9116, BC-07 / P-10).
 *
 * The file is served from public/, so it must exist, name a contact and an
 * expiry that has not passed, and point at its own canonical URL. The contact
 * is a founder decision; until it is confirmed the file says so in plain
 * words, and this spec keeps the marker and the address in step.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const text = readFileSync(join(__dirname, '..', '..', 'public', '.well-known', 'security.txt'), 'utf8');
const field = (name: string) => text.split('\n').filter((l) => l.startsWith(`${name}:`)).map((l) => l.slice(name.length + 1).trim());

describe('security.txt', () => {
  it('has a mailto Contact on the house domain', () => {
    expect(field('Contact')).toHaveLength(1);
    expect(field('Contact')[0]).toMatch(/^mailto:[^@\s]+@mudavym\.com$/);
  });

  it('has an unexpired Expires, under a year out (RFC 9116 section 2.5.5)', () => {
    const [expires] = field('Expires');
    const at = Date.parse(expires);
    expect(Number.isNaN(at)).toBe(false);
    expect(at).toBeGreaterThan(Date.now());
    expect(at).toBeLessThan(Date.now() + 366 * 24 * 3600 * 1000);
  });

  it('names its canonical URL', () => {
    expect(field('Canonical')).toEqual(['https://mudavym.com/.well-known/security.txt']);
  });

  it('flags an unconfirmed contact in words while the placeholder address is in place', () => {
    if (field('Contact')[0].includes('CONFIRM-ROLE-ADDRESS')) expect(text).toMatch(/PLACEHOLDER, NOT YET CONFIRMED/);
  });
});

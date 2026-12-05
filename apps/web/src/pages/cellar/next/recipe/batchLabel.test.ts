/**
 * r111 drinks-r111-g3: the bottle label's day maths and words. The use-by day is the house's made day plus N
 * calendar days, never now + N x 24 h; the made day is the house's day, not the browser's; an unread allergen
 * read never prints as free; nothing here is money.
 */
process.env.TZ = 'America/Los_Angeles'; // not the house's zone, so a browser-day mistake shows
import { describe, expect, it } from 'vitest';
import { ALLERGENS_UNREAD } from './allergenRule';
import { KEEPS_MAX, addDays, buildLabel, dayIn, labelLines, readInitials, readKeeps, sayDay } from './batchLabel';

const label = (over: Partial<Parameters<typeof buildLabel>[0]> = {}) =>
  buildLabel({
    name: 'Negroni', now: new Date('2026-11-28T10:00:00Z'), timeZone: 'Europe/Istanbul', locale: 'tr-TR',
    keeps: { kind: 'days', days: 3 }, head: '1 l bottle: 12 serves, pour 85 ml.', allergens: 'Contains sulphites.', initialsText: '', ...over,
  });

describe('the made day is the house day', () => {
  it('23:30 in an Istanbul house is that day, and 00:30 is the next, whatever the browser says', () => {
    expect(dayIn(new Date('2026-11-28T20:30:00Z'), 'Europe/Istanbul')).toEqual({ y: 2026, m: 11, d: 28 });
    expect(dayIn(new Date('2026-11-28T21:30:00Z'), 'Europe/Istanbul')).toEqual({ y: 2026, m: 11, d: 29 });
    expect(label({ now: new Date('2026-11-28T21:30:00Z') }).made).toBe('29 Kas 2026');
  });
  it('is written in the house form', () => {
    expect(sayDay({ y: 2026, m: 11, d: 28 }, 'tr-TR')).toBe('28 Kas 2026');
    expect(sayDay({ y: 2026, m: 11, d: 28 }, 'en-GB')).toBe('28 Nov 2026');
  });
  it('an unknown zone falls back to the reader, never to nothing', () => {
    expect(dayIn(new Date('2026-11-28T20:30:00Z'), 'Not/AZone')).toEqual({ y: 2026, m: 11, d: 28 });
  });
});

describe('a day that cannot be read is left for a pen', () => {
  it('an unread house zone leaves Made and Use by blank, whatever the days typed, and never the device zone', () => {
    const l = label({ timeZone: undefined, dayUnread: true });
    expect(l.made).toBeNull();
    expect(l.useBy).toBeNull();
    const lines = labelLines(l);
    expect(lines).toContain('Made ______');
    expect(lines).toContain('Use by ______');
    expect(lines.join('\n')).not.toMatch(/2026|2025/);
  });
});

describe('use by is the made day plus N calendar days', () => {
  it('Istanbul: 28 Nov + 3 is 1 Dec, as the label says', () => {
    const l = label({ now: new Date('2026-11-28T20:30:00Z') });
    expect(l.made).toBe('28 Kas 2026');
    expect(l.useBy).toBe('1 Ara 2026');
  });
  it('New York, the day the clocks go back (25 hours long): 00:30 on 1 Nov plus 1 day is 2 Nov, not 1 Nov', () => {
    const l = label({ now: new Date('2026-11-01T04:30:00Z'), timeZone: 'America/New_York', locale: 'en-GB', keeps: { kind: 'days', days: 1 } });
    expect(l.made).toBe('1 Nov 2026');
    expect(l.useBy).toBe('2 Nov 2026');
  });
  it('New York, the day the clocks go forward (23 hours long): 23:30 on 7 Mar plus 1 day is 8 Mar... and plus 2 is 9 Mar', () => {
    const at = new Date('2026-03-08T04:30:00Z'); // 23:30 on 7 Mar in New York (EST)
    expect(label({ now: at, timeZone: 'America/New_York', locale: 'en-GB', keeps: { kind: 'days', days: 1 } }).useBy).toBe('8 Mar 2026');
    expect(label({ now: at, timeZone: 'America/New_York', locale: 'en-GB', keeps: { kind: 'days', days: 2 } }).useBy).toBe('9 Mar 2026');
  });
  it('month, year and leap-day ends are the calendar', () => {
    expect(addDays({ y: 2026, m: 12, d: 30 }, 3)).toEqual({ y: 2027, m: 1, d: 2 });
    expect(addDays({ y: 2028, m: 2, d: 28 }, 1)).toEqual({ y: 2028, m: 2, d: 29 });
    expect(addDays({ y: 2026, m: 11, d: 28 }, KEEPS_MAX)).toEqual({ y: 2027, m: 2, d: 26 });
  });
  it('no days given leaves a blank line for a pen', () => {
    const l = label({ keeps: { kind: 'none' } });
    expect(l.useBy).toBeNull();
    expect(labelLines(l)).toContain('Use by ______');
  });
});

describe('the days and the initials', () => {
  it('days are a whole number from 1 to 90; empty is allowed; the rest cannot be read', () => {
    expect(readKeeps('')).toEqual({ kind: 'none' });
    expect(readKeeps(' 7 ')).toEqual({ kind: 'days', days: 7 });
    expect(readKeeps('90')).toEqual({ kind: 'days', days: 90 });
    for (const bad of ['0', '91', '2.5', '-1', 'x', '1e1']) expect(readKeeps(bad)).toEqual({ kind: 'bad' });
  });
  it('initials are at most four characters, as typed', () => {
    expect(readInitials(' ab ')).toBe('ab');
    expect(readInitials('ABCDEF')).toBe('ABCD');
    expect(readInitials('')).toBe('');
  });
});

describe('what the label says', () => {
  it('lists the drink, made, use by, the pour, the allergens and the initials, in that order', () => {
    expect(labelLines(label({ initialsText: 'AK' }))).toEqual([
      'Negroni', 'Made 28 Kas 2026', 'Use by 1 Ara 2026', '1 l bottle: 12 serves, pour 85 ml.', 'Contains sulphites.', 'Made by AK',
    ]);
  });
  it('an unread allergen read prints as unread and never as free', () => {
    const text = labelLines(label({ allergens: ALLERGENS_UNREAD })).join('\n');
    expect(text).toContain('Allergens could not be read');
    expect(text).not.toMatch(/free/i);
  });
  it('carries no money', () => {
    expect(Object.keys(label()).sort()).toEqual(['allergens', 'head', 'initials', 'made', 'name', 'useBy']);
    expect(labelLines(label()).join('\n')).not.toMatch(/[$€£₺]/);
  });
});

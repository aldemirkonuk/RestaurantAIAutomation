/**
 * "Open first, then remember" — the founder's width rule (2026-09-21),
 * narrowed to one choice for every page (founder, 2026-10-01).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  counterWidth,
  prefsKeyFor,
  readShellPrefs,
  rememberCounterWidth,
  writeShellPrefs,
  type ShellPrefs,
} from './counterPrefs';

const NONE: ShellPrefs = { counter: null, railTucked: false };

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('the counter gives the page the room until a person opens it (ADR 0443)', () => {
  it('starts tucked', () => {
    expect(counterWidth(NONE)).toBe('tucked');
  });

  it('then follows the choice the person made, either way', () => {
    expect(counterWidth(rememberCounterWidth(NONE, 'open'))).toBe('open');
    expect(counterWidth(rememberCounterWidth(NONE, 'tucked'))).toBe('tucked');
  });
});

describe('the choice is the PERSON\'s, kept per device', () => {
  it('is keyed by the user id, so two people on one till do not share it', () => {
    writeShellPrefs('u-1', rememberCounterWidth(NONE, 'tucked'));
    expect(readShellPrefs('u-1').counter).toBe('tucked');
    expect(readShellPrefs('u-2').counter).toBeNull();
    expect(window.localStorage.getItem(prefsKeyFor('u-1'))).not.toBeNull();
  });

  it('without a person, nothing is written and the default rule stands', () => {
    const set = vi.spyOn(window.localStorage, 'setItem');
    writeShellPrefs(null, rememberCounterWidth(NONE, 'tucked'));
    expect(set).not.toHaveBeenCalled();
    expect(readShellPrefs(null)).toEqual(NONE);
  });

  it('blocked storage falls back to the default rule, never a broken shell', () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(readShellPrefs('u-1')).toEqual(NONE);
  });

  it('a stored value that is not a width is ignored, not trusted', () => {
    window.localStorage.setItem(prefsKeyFor('u-1'), JSON.stringify({ counter: 'wide' }));
    expect(readShellPrefs('u-1').counter).toBeNull();
  });

  it("the first build's per-page record reads as never chosen, and keeps the rail", () => {
    window.localStorage.setItem(
      prefsKeyFor('u-1'),
      JSON.stringify({ counter: { '/orders': 'tucked' }, railTucked: true }),
    );
    expect(readShellPrefs('u-1')).toEqual({ counter: null, railTucked: true });
  });
});

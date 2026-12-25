/**
 * r113 menu-g1: the "What the till says about this menu" fold. Read-only,
 * reads only when opened, says a failed read in words (ADR 0020), and moves
 * nothing but the list's `ink` arrival.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuTillCoverage, coverageWords, NOT_RUNG_SHOWN } from './MenuTillCoverage';
import { getTillCoverage, type TillCoverage } from '../../../services/api/menus';

vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getTillCoverage: vi.fn() };
});

const BASE: TillCoverage = {
  menuId: 'm1',
  timezone: 'Europe/Istanbul',
  timezoneReason: null,
  reason: null,
  since: '2026-11-09T12:00:00.000Z',
  checksRead: 40,
  said: null,
  tillOnly: [{ name: 'Lamb shank special', rings: 14 }, { name: 'Ayran', rings: 6 }],
  tillOnlyMore: 0,
  notCompared: [],
  notComparedMore: 0,
  notRung: [{ menuItemId: 'w2', name: 'Chianti', kind: 'drink' }],
  judgedKinds: ['drink'],
  unjudgedKinds: [],
  notRungWhy: null,
  judgedLines: 3,
  unknownAge: 0,
};

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuTillCoverage restaurantId="r1" />
    </QueryClientProvider>,
  );
}

describe('coverageWords', () => {
  it('says the till names and the lines not rung in the house words', () => {
    expect(coverageWords(BASE)).toEqual([
      'The till rang these 5 or more times since 9 Nov, and no current line has that name or its good: Lamb shank special (14), Ayran (6).',
      'Not rung since 9 Nov: Chianti.',
    ]);
  });

  it('counts the rest, names ambiguous names apart, and never says "missing"', () => {
    const w = coverageWords({ ...BASE, tillOnlyMore: 4, notCompared: [{ name: 'House red', rings: 7 }] });
    expect(w[0]).toMatch(/Ayran \(6\), and 4 more\.$/);
    expect(w[1]).toBe('Not compared, because the name fits more than one till item or more than one line: House red (7).');
    expect(w.join(' ')).not.toMatch(/missing|wrong/i);
  });

  it('a capped read says why no line is called not rung, and what it read', () => {
    const w = coverageWords({ ...BASE, said: 'read the latest 20000 checks', notRung: null, notRungWhy: 'The read stopped at the latest 20000 checks, so a line that rang before them could be missed: no line is called not rung.' });
    expect(w[0]).toMatch(/since 9 Nov \(read the latest 20000 checks\)/);
    expect(w[1]).toMatch(/^The read stopped/);
    expect(w.some((x) => x.startsWith('Not rung'))).toBe(false);
  });

  it('a kind the till never rang is said, not listed', () => {
    const w = coverageWords({ ...BASE, unjudgedKinds: ['kitchen'] });
    expect(w).toContain('The till rang no dish on this menu since 9 Nov, so no dish is called not rung.');
    // A till that paired no line at all never claims every line rang.
    const none = coverageWords({ ...BASE, notRung: [], judgedKinds: [], unjudgedKinds: ['drink'] });
    expect(none.some((x) => x.startsWith('Every line'))).toBe(false);
  });

  it('says no line could be judged when none has been on the menu 14 days, instead of saying every line rang', () => {
    const w = coverageWords({ ...BASE, notRung: [], judgedLines: 0, unknownAge: 2 });
    expect(w).toContain('No line has been on the menu 14 days yet (or its start is not known), so none is called not rung.');
    expect(w.some((x) => x.startsWith('Every line'))).toBe(false);
    expect(coverageWords({ ...BASE, notRung: [], judgedLines: 3 }).some((x) => x.startsWith('Every line on the menu for 14 days'))).toBe(true);
  });

  it(`shows at most ${NOT_RUNG_SHOWN} lines not rung and counts the rest`, () => {
    const many = Array.from({ length: NOT_RUNG_SHOWN + 2 }, (_, i) => ({ menuItemId: `w${i}`, name: `Wine ${i}`, kind: 'drink' as const }));
    const w = coverageWords({ ...BASE, notRung: many });
    expect(w[1]).toMatch(/Wine 19, and 2 more\.$/);
  });

  it('says the gateway reason alone when there is no current menu', () => {
    expect(coverageWords({ ...BASE, reason: 'There is no current menu to set beside the till.' })).toEqual(['There is no current menu to set beside the till.']);
  });
});

describe('MenuTillCoverage', () => {
  it('is shut at first, reads only when opened, and the list arrives at ink', async () => {
    vi.mocked(getTillCoverage).mockResolvedValue(BASE);
    renderIt();
    const toggle = screen.getByRole('button', { name: /What the till says about this menu/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveClass('menu-cue'); // 44 px: menu-touch-floor.test.ts
    expect(getTillCoverage).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const list = await screen.findByTestId('menu-till-coverage-list');
    expect(list).toHaveClass('mdv-row');
    expect(list).toHaveAttribute('data-new', 'true');
    expect(getTillCoverage).toHaveBeenCalledWith('r1');
    // Read-only: the fold is the only control.
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('a failed read is said in words, never an empty list', async () => {
    vi.mocked(getTillCoverage).mockRejectedValue(new Error('Request failed with status code 500'));
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: /What the till says/ }));
    expect(await screen.findByTestId('menu-till-coverage-error')).toHaveTextContent('What the till rang could not be read just now');
    expect(screen.queryByTestId('menu-till-coverage-list')).toBeNull();
  });
});

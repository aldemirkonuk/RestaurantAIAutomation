/**
 * The till on the house's day (ADR 0296, F-086).
 *
 * The gateway now files each check on the date its house's clock read when it
 * closed, else when it opened, and answers `timezone` (the zone it filed in)
 * and `zoneUnset` (a house with no zone, whose figures are not stated). These
 * cases pin how the till register reads both: a house with no zone says so,
 * points to Settings and draws nothing; a house with one names it in the
 * basis; and a payload from before ADR 0296, with neither key, reads exactly
 * as it did.
 *
 * The second block is ADR 0296's other web case, a goal's pace in a house
 * with no zone, on the goals desk (its reason, with the till's time-zone
 * Settings link beside it) and the recommendations margin. It also holds the
 * same link beside a goal that could not be scored for want of a zone. It
 * sits in this file so the PR stays within its 15 files.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ahead, projectedBottles, till, type TillWindow, week } from './rp-registers-trade';
import { goals, paceCaption, type GoalsRegister, deadlineWords } from './rp-registers-goals';
import { seats, service } from './rp-registers-house';
import type { GoalsDesk } from './useGoalsDesk';
import { paceOf, toProgressRow } from '@/pages/recommendations/next/rec-masthead';
import { CATALOGUE } from './rp-catalogue';

const ctx = { days: 30 };

const OLD_PAYLOAD = {
  restaurantId: 'r1',
  from: '2026-08-03',
  to: '2026-09-01',
  days: 30,
  posConnected: true,
  revenue: 15146.2,
  checkCount: 98,
  dailySeries: [
    { date: '2026-07-01', revenue: 10945 },
    { date: '2026-08-22', revenue: 4201.2 },
  ],
};

const read = (raw: unknown) => till.select(raw) as TillWindow;

describe('the till — a sale belongs to the house day (ADR 0296)', () => {
  it('reads the zone and the zone-unset flag off the payload', () => {
    expect(read({ ...OLD_PAYLOAD, timezone: 'America/Los_Angeles', zoneUnset: false })).toMatchObject({
      timezone: 'America/Los_Angeles',
      zoneUnset: false,
    });
    expect(read({ ...OLD_PAYLOAD, from: null, to: null, timezone: null, zoneUnset: true })).toMatchObject({
      timezone: null,
      zoneUnset: true,
    });
  });

  it('[REVERT-FAILS] marks a day the till rang no check, and only that day, for the tip', () => {
    const view = till.view(read({ ...OLD_PAYLOAD, timezone: 'America/Los_Angeles', zoneUnset: false }), ctx);
    const rows = view.cats!.data;
    const withCheck = rows.filter((r) => r.value !== null);
    const without = rows.filter((r) => r.value === null);
    expect(withCheck.length).toBe(1);
    expect(without.length).toBeGreaterThan(0);
    expect(withCheck.every((r) => !r.noCheck)).toBe(true);
    expect(without.every((r) => r.noCheck === true && /· no check$/.test(r.full ?? ''))).toBe(true);
  });

  it('says a house with no zone has no days to file, links to the time-zone setting, and draws no figure', () => {
    const view = till.view(
      read({
        restaurantId: 'r1',
        from: null,
        to: null,
        days: 30,
        timezone: null,
        zoneUnset: true,
        posConnected: true,
        revenue: null,
        checkCount: null,
        dailySeries: [],
      }),
      ctx,
    );
    expect(view.figures).toEqual([]);
    expect(view.basis).toEqual([]);
    expect(view.cats).toBeUndefined();
    expect(view.matrix).toBeUndefined();
    expect(view.table).toBeUndefined();

    render(<MemoryRouter>{view.say}</MemoryRouter>);
    expect(
      screen.getByText(/This house’s time zone isn’t set, so no sale can be filed on the house’s day yet/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set the time zone in Settings' })).toHaveAttribute(
      'href',
      '/settings?tab=time-zone',
    );
  });

  it('still says "no POS" first for a house with neither a till nor a zone', () => {
    const view = till.view(
      read({ ...OLD_PAYLOAD, posConnected: false, revenue: null, checkCount: null, dailySeries: [], timezone: null, zoneUnset: true }),
      ctx,
    );
    render(<MemoryRouter>{view.say}</MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Connect a till in Settings' })).toHaveAttribute(
      'href',
      '/settings?tab=pos',
    );
  });

  it("names the house's zone in the basis", () => {
    const view = till.view(read({ ...OLD_PAYLOAD, timezone: 'America/Los_Angeles', zoneUnset: false }), ctx);
    expect(view.basis[0]).toBe(
      "Takings of checks that were not voided, between 2026-08-03 and 2026-09-01, each check filed on the house's day in America/Los_Angeles by when it closed, else when it opened.",
    );
    expect(view.figures.map((f) => f.label)).toEqual(['Taken', 'Checks', 'Average check']);
  });

  // r109 reports-r109-5: "Show the working" says the till in the house's
  // words. A raw column name ("pos_checks.total") is the database talking;
  // the window and the voided rule it states must stay exactly the same.
  it('says the working in the house\'s words, never a column name, with the same window and voided rule', () => {
    const withZone = till.view(read({ ...OLD_PAYLOAD, timezone: 'America/Los_Angeles', zoneUnset: false }), ctx);
    const noZone = till.view(read(OLD_PAYLOAD), ctx);
    const room = seats.view(
      seats.select({ sinceDays: 90, checksInWindow: 2, dataStatus: 'live', tables: [{ tableId: 't1', label: 'T1', seats: 4, checks: 2, revenue: 90 }] }) as never,
      { days: 90 },
    );
    const floor = service.view(
      service.select({ sinceDays: 90, checksInWindow: 2, dataStatus: 'live', waiters: [{ name: 'Ada', checks: 2, revenue: 90, avgCheck: 45 }] }) as never,
      { days: 90 },
    );
    for (const view of [withZone, noZone, room, floor]) {
      const text = view.basis.filter(Boolean).join(' ');
      expect(text).not.toMatch(/pos_checks/);
      expect(text).toMatch(/not voided/);
    }
    expect(noZone.basis[0]).toContain('between 2026-08-03 and 2026-09-01');
    expect(room.basis[0]).toContain('over the last 90 days');
    expect(floor.basis[0]).toContain('over the last 90 days');
  });

  it('reads a payload from before ADR 0296 as it always did', () => {
    const w = read(OLD_PAYLOAD);
    expect(w).toMatchObject({ timezone: null, zoneUnset: false });
    const view = till.view(w, ctx);
    expect(view.basis[0]).toBe('Takings of checks that were not voided, between 2026-08-03 and 2026-09-01.');
    expect(view.figures.map((f) => f.label)).toEqual(['Taken', 'Checks', 'Average check']);
    expect(view.table?.rows.map((r) => r.key)).toEqual(['2026-07-01', '2026-08-22']);
  });
});

describe('the till does not count an unpriced check as a $0 sale (r111 reports)', () => {
  const PRICED = { ...OLD_PAYLOAD, revenue: 12000, checkCount: 150, pricedCheckCount: 100 };
  const fig = (v: ReturnType<typeof till.view>, label: string) => v.figures.find((f) => f.label === label)?.value;

  it('[REVERT-FAILS] Average check divides the takings by the priced checks, and Taken says over how many', () => {
    const v = till.view(read(PRICED), ctx);
    expect(fig(v, 'Average check')).toContain('120');
    expect(fig(v, 'Checks')).toContain('150');
    expect(v.notes.join(' ')).toContain('Taken is over 100 of 150 checks: 50 checks carried no total');
  });

  it('[REVERT-FAILS] a gateway that does not say, or one whose checks all carry a total, says nothing and divides by every check', () => {
    const old = till.view(read({ ...OLD_PAYLOAD, revenue: 9800, checkCount: 98 }), ctx);
    expect(fig(old, 'Average check')).toContain('100');
    expect(old.notes).toEqual([]);
    const whole = till.view(read({ ...OLD_PAYLOAD, revenue: 9800, checkCount: 98, pricedCheckCount: 98 }), ctx);
    expect(whole.notes).toEqual([]);
  });

  it('says it for one check in the singular', () => {
    const v = till.view(read({ ...OLD_PAYLOAD, revenue: 900, checkCount: 10, pricedCheckCount: 9 }), ctx);
    expect(v.notes.join(' ')).toContain('1 check carried no total, so the takings and the average check leave it out.');
  });
});

describe('the till says when takings are not known, and when two windows do not cover the same checks (r112 reports)', () => {
  const fig = (v: ReturnType<typeof till.view>, label: string) => v.figures.find((f) => f.label === label)?.value;

  it('[REVERT-FAILS] checks that all carry no total say the takings are not known, not that no check fell', () => {
    const v = till.view(
      read({ ...OLD_PAYLOAD, revenue: null, checkCount: 40, pricedCheckCount: 0, dailySeries: [] }),
      ctx,
    );
    expect(String(v.say)).toBe('40 checks rang and none carried a total, so the takings are not known.');
    expect(fig(v, 'Taken')).toBe('—');
    expect(String(v.say)).not.toContain('no check fell');
  });

  // 60 days read as one: 30 shown, 30 prior. Prior had 30 unpriced of 100, the shown none.
  const day = (n: number) => `2026-07-${String(n).padStart(2, '0')}`;
  const series = Array.from({ length: 4 }, (_, i) => ({ date: day(i + 1), revenue: 100, checks: 10 }));
  const doubled = (shown: { checks: number; priced: number }, whole: { checks: number; priced: number }) =>
    till.withShown!(
      read({
        ...OLD_PAYLOAD,
        from: day(1),
        to: day(4),
        days: 4,
        revenue: 400,
        checkCount: whole.checks,
        pricedCheckCount: whole.priced,
        dailySeries: series,
      }),
      // The shown read is the same window as the split's (integ: withShown takes its checks only then).
      read({ ...OLD_PAYLOAD, from: day(3), to: day(4), days: 2, revenue: 200, checkCount: shown.checks, pricedCheckCount: shown.priced }),
    );
  const cctx = { days: 2, compare: true };

  it('[REVERT-FAILS] a prior half with unpriced checks leaves the percentage unsaid and says why', () => {
    const v = till.view(doubled({ checks: 20, priced: 20 }, { checks: 40, priced: 30 }), cctx);
    expect(fig(v, 'Against the prior window')).toBe('—');
    expect(v.notes.join(' ')).toContain('0 checks in this window and 10 checks in the prior carried no total');
  });

  it('keeps the percentage when both halves are fully priced', () => {
    const v = till.view(doubled({ checks: 20, priced: 20 }, { checks: 40, priced: 40 }), cctx);
    expect(fig(v, 'Against the prior window')).toBe('0.0%');
  });
});

/** The gateway's sentence (`house-day.ts` HOUSE_ZONE_UNSET_PACE), as it arrives. */
const NO_ZONE_PACE =
  "This house's time zone isn't set, so the deadline has no midnight on the house's clock and the pace is not judged. An owner or manager can set it in Settings, under Time zone.";

/** A days-of-stock goal with a deadline, scored in a house with no zone. */
const STOCK = {
  goal: {
    id: 'g-stock',
    name: 'Days of stock',
    metric_key: 'days_of_inventory',
    direction: 'at_most',
    deadline: '2026-09-30',
    period: 'custom',
  },
  metricLabel: 'Days of stock',
  unit: 'days',
  current: 42,
  target: 30,
  progressPct: 1.4,
  expectedByNow: null,
  onTrack: null,
  daysLeft: null,
  paceUnread: NO_ZONE_PACE,
  projectedAtDeadline: null,
  projectionHitsTarget: null,
};
const NO_DEADLINE = { ...STOCK, goal: { ...STOCK.goal, deadline: null }, paceUnread: null };

const book = (...rows: unknown[]) =>
  goals.select({ status: 'active', goals: rows, total: rows.length }) as GoalsRegister;

/** A read-only desk: the card's sentences are what is under test. */
const desk = {
  canWrite: false,
  readOnlyReason: null,
  busy: null,
  refusals: {},
  asking: null,
  proposal: null,
} as unknown as GoalsDesk;

describe('the till is a sales figure, withheld from staff (ADR 0298 decision 9, ADR 0348)', () => {
  it('names owner and manager as its readers, so the page never asks for it for staff', () => {
    expect(till.readers).toEqual(['owner', 'manager']);
  });

  it('says a withheld answer is withheld, never "no POS", and draws no figure', () => {
    const w = read({
      restaurantId: 'r1',
      days: 30,
      salesWithheld: true,
      from: null,
      to: null,
      timezone: null,
      zoneUnset: null,
      posConnected: null,
      revenue: null,
      checkCount: null,
      dailySeries: null,
      consumption: null,
    });
    expect(w.salesWithheld).toBe(true);
    const view = till.view(w, ctx);
    render(<MemoryRouter>{view.say}</MemoryRouter>);
    expect(screen.getByText('The till register is written for owners and managers. Nothing below is claimed.')).toBeInTheDocument();
    expect(screen.queryByText(/No POS check has ever landed/)).toBeNull();
    expect(view.figures).toEqual([]);
  });

  it('reads an answer without the flag as not withheld', () => {
    expect(read(OLD_PAYLOAD).salesWithheld).toBe(false);
  });
});

describe("a goal's pace in a house with no time zone (ADR 0296)", () => {
  it('reads the reason off the payload, and a payload without one as none', () => {
    expect(book(STOCK).goals[0].paceUnread).toBe(NO_ZONE_PACE);
    const old: Record<string, unknown> = { ...STOCK };
    delete old.paceUnread;
    expect(book(old).goals[0].paceUnread).toBeNull();
  });

  it('says why a goal with a deadline has no pace, and never "No deadline" or "not enough history"', () => {
    const view = goals.view(book(STOCK), { days: 30, goals: desk });
    render(<MemoryRouter>{view.node}</MemoryRouter>);
    expect(screen.getByText(/· by 30 Sept? 2026/)).toBeInTheDocument();
    expect(screen.getByText(NO_ZONE_PACE)).toBeInTheDocument();
    expect(screen.queryByText(/No deadline/)).toBeNull();
    expect(screen.queryByText(/not enough history/)).toBeNull();
  });

  it("draws the till's time-zone Settings link beside the no-zone pace reason, and beside no other caption", () => {
    /** The goal card's link to the time-zone setting, or null when it draws none. */
    const zoneLink = (row: unknown) => {
      const { unmount } = render(<MemoryRouter>{goals.view(book(row), { days: 30, goals: desk }).node}</MemoryRouter>);
      const link = screen.queryByRole('link', { name: 'Set the time zone in Settings' });
      const found = link && { href: link.getAttribute('href'), caption: link.closest('p')?.textContent };
      unmount();
      return found;
    };
    expect(zoneLink(STOCK)).toEqual({
      href: '/settings?tab=time-zone',
      caption: `${NO_ZONE_PACE} Set the time zone in Settings`,
    });
    // A house with a zone: the gateway judged the pace and sent no reason.
    expect(zoneLink({ ...STOCK, onTrack: true, daysLeft: 29, paceUnread: null })).toBeNull();
    // A deadline with no pace and no reason: the "not computed" caption.
    expect(zoneLink({ ...STOCK, paceUnread: null })).toBeNull();
    // A reason with no deadline: the caption is "No deadline", which needs no
    // zone, so no link — even if a reason rode along.
    expect(zoneLink({ ...NO_DEADLINE, paceUnread: NO_ZONE_PACE })).toBeNull();
    // A judged pace beside a stray reason: the caption is the judgement
    // ("Behind the pace…"), not the reason, so no link.
    expect(zoneLink({ ...STOCK, onTrack: false, daysLeft: 3 })).toBeNull();
  });

  it('draws the same link beside a goal that could not be scored for want of a zone, and beside no other reason', () => {
    /** The gateway's sentence (`house-day.ts` HOUSE_ZONE_UNSET), as it arrives. */
    const NO_ZONE =
      "This house's time zone isn't set, so no sale can be filed on the house's day yet. An owner or manager can set it in Settings, under Time zone.";
    const covers = { ...STOCK.goal, id: 'g-covers', name: 'Covers', metric_key: 'checks', direction: 'at_least' };
    /** The card's link to the time-zone setting, with its paragraph, or null. */
    const zoneLink = (row: unknown) => {
      const { unmount } = render(<MemoryRouter>{goals.view(book(row), { days: 30, goals: desk }).node}</MemoryRouter>);
      const link = screen.queryByRole('link', { name: 'Set the time zone in Settings' });
      const found = link && { href: link.getAttribute('href'), caption: link.closest('p')?.textContent };
      unmount();
      return found;
    };
    expect(zoneLink({ goal: covers, unreadable: true, reason: NO_ZONE, zoneUnset: true })).toEqual({
      href: '/settings?tab=time-zone',
      // The reason's own full stop is dropped inside the parentheses.
      caption: `This goal could not be scored (${NO_ZONE.slice(0, -1)}). Nothing below it is claimed. Set the time zone in Settings`,
    });
    // Another reason, such as a refused read: no link.
    expect(
      zoneLink({ goal: covers, unreadable: true, reason: 'The POS checks in this window could not be read whole.', zoneUnset: false }),
    ).toBeNull();
    // A gateway from before the flag sends the sentence without it: no link.
    expect(zoneLink({ goal: covers, unreadable: true, reason: NO_ZONE })).toBeNull();
    // The flag is read only off an entry that could not be scored.
    expect(book({ ...STOCK, zoneUnset: true }).goals[0].zoneUnset).toBe(false);
  });

  it('says the pace was not computed when a deadline has no pace and no reason came with it', () => {
    expect(paceCaption(book({ ...STOCK, paceUnread: null }).goals[0])).toBe(
      'The pace against this deadline was not computed.',
    );
  });

  it('still says "No deadline" for a goal with none, and reads a paced goal as before', () => {
    expect(paceCaption(book(NO_DEADLINE).goals[0])).toBe(
      'No deadline, so there is no schedule to be ahead or behind of.',
    );
    expect(paceCaption(book({ ...STOCK, onTrack: true, daysLeft: 29, paceUnread: null }).goals[0])).toBe(
      // STOCK is a ceiling (keep at most), read in a ceiling's words (R-F6).
      'Within the schedule this limit allows, 29 days left. There is not enough history to project the deadline, so none is drawn.',
    );
  });

  it('keeps the summary tile from saying no goal carries a deadline when one does', () => {
    const note = (reg: GoalsRegister) => goals.view(reg, { days: 30 }).figures?.find((f) => f.label === 'On pace')?.note;
    expect(note(book(STOCK))).toBe('no goal’s pace was judged; each goal says why');
    expect(note(book(NO_DEADLINE))).toBe('no goal carries a deadline, so none has a pace');
  });

  it('calls it "Pace unknown" in the recommendations margin, and keeps "No deadline" for a goal with none', () => {
    expect(paceOf(toProgressRow(STOCK))).toBe('Pace unknown');
    expect(paceOf(toProgressRow(NO_DEADLINE))).toBe('No deadline');
  });
});

describe('the forecast says bottles the way bottles are counted (browser walk 2026-11-12)', () => {
  const payload = {
    model: 'holt_winters',
    modelFitted: true,
    horizon: 14,
    history: { dates: ['2026-11-10', '2026-11-11'], values: [14, 15] },
    forecast: [
      { date: '2026-11-12', value: 14.4974 },
      { date: '2026-11-13', value: 0.4 },
    ],
    totalForecastDemand: 202.964,
    accuracy: null,
  };

  it('the fortnight is "203 bottles", never "202.964", and no model key is printed', () => {
    const view = ahead.view(ahead.select(payload), ctx);
    const next = view.figures?.find((f) => f.label === 'Next 14 days');
    expect(next?.value).toBe('203 bottles');
    expect(JSON.stringify(view.figures)).not.toMatch(/holt_winters|202\.964/);
  });

  it('a day keeps one place, so a slow day is not drawn as none', () => {
    const view = ahead.view(ahead.select(payload), ctx);
    expect(view.table?.rows.map((r) => r.cells[1])).toEqual(['14.5', '0.4']);
    expect(view.cats?.format?.(14.4974)).toBe('14.5');
  });

  it('a total above nothing that rounds to none is "under 1 bottle"; an unknown is the dash', () => {
    expect(projectedBottles(0.3, 'total')).toBe('under 1 bottle');
    expect(projectedBottles(1, 'total')).toBe('1 bottle');
    expect(projectedBottles(1203.4, 'total')).toBe('1,203 bottles');
    expect(projectedBottles(0, 'total')).toBe('0 bottles');
    expect(projectedBottles(null, 'total')).toBe('—');
  });
});

describe('the money registers and the feed for staff (ADR 0348 decision 3)', () => {
  it('[REVERT-FAILS] names owner and manager as the readers of menu engineering, spend pacing and the bench', async () => {
    const { quadrants } = await import('./rp-registers-house');
    const { bench } = await import('./rp-registers-bench');
    const { pacing } = await import('./rp-registers-trade');
    expect(quadrants.readers).toEqual(['owner', 'manager']);
    expect(pacing.readers).toEqual(['owner', 'manager']);
    expect(bench.readers).toEqual(['owner', 'manager']);
  });

  it('[REVERT-FAILS] a feed with every sentence withheld says so, never "no insight yet"', async () => {
    const { reading } = await import('./rp-registers-trade');
    const rows = reading.select({ source: 'stored', insights: [], withheldForRole: 5 });
    const view = reading.view(rows, ctx);
    expect(view.say).toBe(
      'Nothing here is written for your role. 5 sentences are about money, the till or a named person, and are written for owners and managers.',
    );
    expect(view.figures).toEqual([]);
  });

  it('[REVERT-FAILS] a feed with some sentences withheld counts them in a note', async () => {
    const { reading } = await import('./rp-registers-trade');
    const rows = reading.select({
      insights: [{ candidate_key: 'wine.stockout_risk.peer_rank', sentence: 'Öküzgözü runs out first.', category: 'risk', score: 1 }],
      withheldForRole: 1,
    });
    expect(rows).toHaveLength(1);
    const view = reading.view(rows, ctx);
    expect(view.notes).toContain(
      '1 sentence is about money, the till or a named person, and is written for owners and managers.',
    );
  });

  it('reads a feed with nothing withheld as it always did', async () => {
    const { reading } = await import('./rp-registers-trade');
    const rows = reading.select({ insights: [] }) as import('./rp-registers-trade').ReadingRows;
    expect(rows.withheldForRole).toBeUndefined();
    // The empty sentence ends with its next step (withStep, r36 gap 5): read
    // the sentence itself, the first child, not the fragment's toString.
    const say = reading.view(rows, ctx).say as { props: { children: unknown[] } };
    expect(String(say.props.children[0])).toMatch(/^The engine has produced no insight/);
  });

  it('withheldByGateway reads a withheld lens and the withheld till, and nothing else', async () => {
    const { withheldByGateway } = await import('./useReportsNextData');
    expect(withheldByGateway({ withheldForRole: ['money'] })).toBe(true);
    expect(withheldByGateway({ salesWithheld: true })).toBe(true);
    expect(withheldByGateway({ withheldForRole: [] })).toBe(false);
    expect(withheldByGateway({ insights: [], withheldForRole: 3 })).toBe(false);
    expect(withheldByGateway([])).toBe(false);
    expect(withheldByGateway(null)).toBe(false);
  });
});

describe('a sentence with no category (r28 gap 20)', () => {
  it('[REVERT-FAILS] is counted as not filed, never as sales', () => {
    const rows = CATALOGUE.reading.select!({
      insights: [
        { candidate_key: 'overall.bottles.vs_prev_period_7d', sentence: 'Bottles are up 4.', score: 2 },
        { candidate_key: 'overall.revenue.vs_prev_period_7d', sentence: 'Sales are up.', category: 'sales', score: 1 },
      ],
    }) as Array<{ category: string }>;
    expect(rows.map((r) => r.category)).toEqual(['unfiled', 'sales']);
    const view = CATALOGUE.reading.view!(rows as never, {} as never) as {
      cats: { data: Array<{ label: string; value: number }> };
    };
    expect(view.cats.data.map((d) => [d.label, d.value]).sort()).toEqual([
      ['Not filed', 1],
      ['Sales', 1],
    ]);
  });
});

describe("a goal's deadline is written as a date (r28 gap 21)", () => {
  it('[REVERT-FAILS] says "31 Dec 2026", never the stored 2026-12-31', () => {
    expect(deadlineWords('2026-12-31')).toBe('31 Dec 2026');
    expect(deadlineWords('2026-01-01')).toBe('1 Jan 2026');
  });

  it('reads the date as a calendar date, so no clock moves it a day', () => {
    expect(deadlineWords('2026-03-01T00:00:00.000Z')).toBe('1 Mar 2026');
  });

  it('shows what it cannot read as a date as it was sent', () => {
    expect(deadlineWords('2026-02-30')).toBe('2026-02-30');
    expect(deadlineWords('end of season')).toBe('end of season');
  });

  it('[REVERT-FAILS] the table and the card print the written date', () => {
    const goal = { ...STOCK, goal: { ...STOCK.goal, deadline: '2026-12-31' }, paceUnread: null };
    const v = goals.view(book(goal), { days: 30 });
    expect(v.table!.rows[0].cells[3]).toBe('31 Dec 2026');
    expect(goals.view(book(NO_DEADLINE), { days: 30 }).table!.rows[0].cells[3]).toBe('—');
    const node = v.node;
    if (node) {
      render(<MemoryRouter>{node}</MemoryRouter>);
      expect(screen.getByText(/by 31 Dec 2026/)).toBeInTheDocument();
      expect(screen.queryByText(/2026-12-31/)).toBeNull();
    }
  });
});

// r110 reports-r110-4: the rest of DD-r109-2. #2323 gave the till its words;
// the week's shape, the stretch line and every other sentence the page writes
// itself say the house's words too. A prose literal (one with a space in it)
// in a register file never carries a snake_case table or column name; a bare
// enum code ('at_least') is data, not prose, and is not read out.
describe("the page's own working is in the house's words, on every cutting (r110)", () => {
  const SNAKE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/;
  const FILES = ['rp-registers-trade.tsx', 'rp-registers-house.tsx', 'rp-registers-goals.tsx', 'rp-registers-bench.tsx', 'rp-stretch.ts'];
  const prose = (file: string) => {
    const src = readFileSync(resolve(__dirname, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[\s;,(){}])\/\/[^\n]*/g, '$1');
    const lits = src.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
    // An expression inside a template (`${g.direction === 'at_most' ? ...}`) is code, not prose.
    return lits.map((l) => l.replace(/\$\{[^{}]*\}/g, '${}')).filter((l) => /\s/.test(l.slice(1, -1)));
  };

  it('[REVERT-FAILS] no sentence a register file writes names a table or column', () => {
    const named = FILES.flatMap((f) => prose(f).filter((l) => SNAKE.test(l)).map((l) => `${f}: ${l.slice(0, 80)}`));
    expect(named).toEqual([]);
    // The scan reads real sentences, so an empty answer is not an empty scan.
    expect(prose('rp-registers-trade.tsx').length).toBeGreaterThan(50);
  });

  it("[REVERT-FAILS] the week's shape, read before the server names its basis, keeps its window and its blank-not-zero rule", () => {
    const view = week.view(week.select({ weekdayProfile: [{ day: 'Friday', mean: 3, stdev: 1, n: 12 }] }) as never, ctx);
    const line = String(view.basis[0]);
    expect(line).not.toMatch(SNAKE);
    expect(line).toContain('over the last 90 days');
    expect(line).toContain('left blank rather than drawn at zero');
  });
});

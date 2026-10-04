/**
 * ADR 0302 (AW24) — a booth or event check is its own row, "Booth & events".
 *
 * The analytics walk on Tuzlu Rüzgar (2026-10-03) found the street-fair
 * booth's two checks ($7,709.52, rung up under Kerem) read as Kerem's table
 * service. The founder ruled: "Own row, POS field". The gateway now leaves
 * those checks out of every server and table row and sends them once, as
 * `boothAndEvents`. These cases pin how "The room" and "Who served it" read
 * that key, through the registers' own `select` and `view`:
 *
 *  - the row sits at the foot of the table, ruled off, and is never a bar or
 *    a point (set among the servers it would be ranked as one);
 *  - a window that holds only booth checks draws the row instead of the
 *    empty-state sentence, and the sentence becomes a note;
 *  - a payload without the key (an older gateway) renders exactly as before.
 */

import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { seats, service } from './rp-registers-house';
import { DataTable } from './rp-plot';
import { money, ratioPct } from './rp-format';
import type { AnalysisView } from './rp-view';
import type { ViewCtx } from './rp-spec';

const ctx = { days: 90 } as ViewCtx;
const BASIS = 'Booth and event checks count in takings, and in no server or table figure.';
const booth = {
  label: 'Booth & events',
  checks: 2,
  revenue: 7709.52,
  covers: 0,
  avgCheck: 3854.76,
  wineAttachRate: 0,
  tipPct: 0,
  revenuePerCover: null,
};
const SERVICE = {
  sinceDays: 90,
  dataStatus: 'live',
  checksInWindow: 42,
  latestCheckAt: '2026-08-30T19:00:00.000Z',
  adjusted: null,
  waiters: [
    { name: 'Kerem', checks: 40, revenue: 7690, avgCheck: 192.25, wineAttachRate: 0.4, tipPct: 0.1287, revenuePerCover: 60 },
  ],
};
const SEATS = {
  sinceDays: 90,
  dataStatus: 'live',
  checksInWindow: 14,
  latestCheckAt: '2026-08-30T19:00:00.000Z',
  tables: [
    { tableId: 't1', label: 'T1', zone: 'Terrace', seats: 4, checks: 12, revenue: 900, covers: 30, avgCheck: 75, revenuePerSeat: 225, seatUtilization: 0.4, wineAttachRate: 0.5 },
    { tableId: 't2', label: 'T2', zone: null, seats: 2, checks: 0, revenue: 0, covers: 0, avgCheck: null, revenuePerSeat: null, seatUtilization: null, wineAttachRate: null },
  ],
};

const read = (spec: typeof seats, raw: unknown): AnalysisView => spec.view(spec.select(raw), ctx);
const lastRow = (v: AnalysisView) => v.table!.rows[v.table!.rows.length - 1];
const text = (v: AnalysisView) => JSON.stringify({ ...v, cats: v.cats?.data, points: v.points?.data });

describe('booth and event checks keep their own row (ADR 0302)', () => {
  it('who served it: the row is at the foot of the table, ruled off, and not a bar', () => {
    const v = read(service, { ...SERVICE, boothAndEvents: booth });
    expect(v.say).toBeUndefined();
    expect(v.table!.rows.map((r) => r.key)).toEqual(['Kerem', 'booth-and-events']);
    expect(lastRow(v)).toEqual({
      key: 'booth-and-events',
      apart: true,
      cells: ['Booth & events', '2', money(3854.76, 'table'), ratioPct(0), ratioPct(0)],
    });
    expect(v.cats!.data.map((d) => d.label)).toEqual(['Kerem']);
    expect(v.figures.find((f) => f.label === 'Servers with a check')!.value).toBe('1');
    expect(v.notes).toContain(
      '2 booth and event checks have their own row, "Booth & events", at the foot of the table. They count in takings but in no server figure.',
    );
    expect(v.basis).toContain(BASIS);
  });

  it('the room: the row is at the foot of the table, and neither a bar nor a point', () => {
    const v = read(seats, { ...SEATS, boothAndEvents: { ...booth, checks: 1, avgCheck: 7709.52 } });
    expect(v.say).toBeUndefined();
    expect(lastRow(v)).toEqual({
      key: 'booth-and-events',
      apart: true,
      cells: ['Booth & events', '1', money(7709.52, 'table'), money(7709.52, 'table'), ratioPct(0)],
    });
    expect(v.cats!.data.map((d) => d.label)).toEqual(['T1']);
    expect(v.points!.data.map((d) => d.name)).toEqual(['T1']);
    expect(v.notes).toContain(
      '1 booth or event check has its own row, "Booth & events", at the foot of the table. It counts in takings but in no table figure.',
    );
    expect(v.basis).toContain(BASIS);
  });

  it('a window holding only booth checks draws the row, and the empty sentence is a note', () => {
    const v = read(service, { ...SERVICE, waiters: [], checksInWindow: 2, boothAndEvents: booth });
    expect(v.say).toBeUndefined();
    expect(v.cats).toBeUndefined();
    expect(v.table!.rows.map((r) => r.key)).toEqual(['booth-and-events']);
    expect(v.notes[0]).toBe("The window's only checks are booth and event checks, which no server row takes.");

    const room = read(seats, { ...SEATS, tables: [SEATS.tables[1]], checksInWindow: 3, boothAndEvents: booth });
    expect(room.say).toBeUndefined();
    expect(room.table!.rows.map((r) => r.key)).toEqual(['booth-and-events']);
    expect(room.notes[0]).toBe(
      '1 table is mapped, and the one other check in the last 90 days was not attributed to any of them — that is an absent attribution, not an empty room.',
    );
  });

  it('no table mapped: the room still says so, and counts the booth checks it cannot seat', () => {
    const v = read(seats, { ...SEATS, tables: [], boothAndEvents: booth });
    expect(v.say).toContain('No table is mapped for this restaurant yet');
    expect(v.notes).toEqual(['2 booth and event checks in the window count in takings but in no table figure.']);
  });

  it('a payload without the key renders exactly as before', () => {
    for (const [spec, raw] of [
      [service, SERVICE],
      [seats, SEATS],
    ] as const) {
      const v = read(spec, raw);
      expect(text(v)).not.toMatch(/[Bb]ooth/);
      expect(v.table!.rows.every((r) => r.apart === undefined)).toBe(true);
    }
    // And the empty state is still the sentence, not a drawing.
    expect(read(service, { ...SERVICE, waiters: [], checksInWindow: 7 }).say).toMatch(/^None of the 7 checks/);
  });

  it('a new gateway with no booth check in the window: the rule is in the basis, and there is no row', () => {
    const v = read(service, { ...SERVICE, boothAndEvents: null });
    expect(v.basis).toContain(BASIS);
    expect(v.table!.rows.map((r) => r.key)).toEqual(['Kerem']);
  });

  it('the table rules the row off from the ones above it', () => {
    const v = read(service, { ...SERVICE, boothAndEvents: booth });
    const { container } = render(<DataTable table={v.table!} />);
    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-apart')).toBeNull();
    expect(rows[1].getAttribute('data-apart')).toBe('true');
    expect(rows[1].textContent).toContain('Booth & events');
  });
});

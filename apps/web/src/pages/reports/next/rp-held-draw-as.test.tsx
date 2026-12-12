/**
 * A register held from this reader offers no choice that cannot draw (r115 reports-7,
 * WALK-reports-r114 finding 11). A staff reader's till is held back (never asked, ADR 0348)
 * or answers `salesWithheld` (a role the page took for a manager); either way every drawing
 * says the one sentence, so "Draw as" (Running total, What moved it, ...), compare and grain
 * are not offered, on the sheet or full screen. An owner's till still offers them all.
 * This is the staff walk, as a spec: the live walk needs a stack and was not run.
 * [REVERT-FAILS] marks the cases the named mutant fails.
 */
import { cloneElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Cutting from './Cutting';
import { CATALOGUE } from './rp-catalogue';
import { failureLine, heldBackFailure } from './rp-format';
import { ANALYSIS_IDS, GRAPH_LABEL, type AnalysisId, type GraphType } from './rp-sheet';
import { daysBetween, till } from './rp-registers-trade';
import type { ArrangeApi } from './rp-arrange';
import type { Register } from './useReportsNextData';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 640, height: 320 } as never),
  };
});

const noop = vi.fn();
const arrange: ArrangeApi = {
  ...{ picked: null, origin: null, message: '', cols: 12, keyDown: () => noop },
  ...{ pickUp: noop, place: noop, cancel: noop, nudge: noop, resize: noop },
};

const FROM = '2026-08-03';
const TO = '2026-10-01';
/** 60 whole days for a 30-day window compared with the 30 before it: Running total and What moved it both draw. */
const owner = till.select({
  posConnected: true,
  revenue: 6000,
  checkCount: 60,
  pricedCheckCount: 60,
  from: FROM,
  to: TO,
  days: 60,
  timezone: 'America/Los_Angeles',
  zoneUnset: false,
  firstCheckDay: '2026-01-01',
  dailySeries: daysBetween(FROM, TO).map((date) => ({ date, revenue: 100, checks: 1, pricedChecks: 1 })),
});
/** The gateway's answer to a reader it reads as staff (pos-revenue.spec.ts pins the gate). */
const salesWithheld = till.select({
  posConnected: true,
  salesWithheld: true,
  revenue: null,
  checkCount: null,
  from: FROM,
  to: TO,
  days: 60,
  dailySeries: null,
});
const STAFF = heldBackFailure(['owner', 'manager'], 'staff');
const answered = (data: unknown): Register<unknown> => ({ data, loading: false, failure: null, refetch: vi.fn() });
const heldBack = (): Register<unknown> => ({ data: undefined, loading: false, failure: STAFF, refetch: vi.fn() });

function paint(
  id: AnalysisId,
  register: Register<unknown>,
  { flat = false, arranging = false, graph, onGraph = vi.fn() }: { flat?: boolean; arranging?: boolean; graph?: GraphType; onGraph?: (g: GraphType) => void } = {},
) {
  return render(
    <MemoryRouter initialEntries={[flat ? `/reports?flat=${id}` : '/reports']}>
      <Cutting
        id={id}
        graph={graph ?? CATALOGUE[id].graphs[0] ?? 'table'}
        register={register}
        ctx={{ days: 30, compare: id === 'till' }}
        arranging={arranging}
        swapOptions={ANALYSIS_IDS.map((i) => ({ id: i, taken: false }))}
        arrange={arrange}
        onGraph={onGraph}
        onSwap={vi.fn()}
        onRemove={vi.fn()}
        onDays={vi.fn()}
        onCompare={vi.fn()}
        onGrain={vi.fn()}
      />
    </MemoryRouter>,
  );
}

const optionsOf = (scope: HTMLElement, title: string) =>
  within(scope)
    .queryByRole('combobox', { name: `Draw ${title} as` })
    ?.querySelectorAll('option') ?? [];
const labels = (opts: ArrayLike<HTMLOptionElement> | NodeListOf<HTMLOptionElement>) =>
  Array.from(opts as ArrayLike<HTMLOptionElement>).map((o) => o.textContent);

describe('the till full screen, owner against staff', () => {
  it('an owner comparing is offered Running total and What moved it, compare and grain (control)', () => {
    paint('till', answered(owner), { flat: true });
    const dialog = screen.getByRole('dialog', { name: 'Through the till' });
    const offered = labels(optionsOf(dialog, 'Through the till'));
    expect(offered).toContain(GRAPH_LABEL.running);
    expect(offered).toContain(GRAPH_LABEL.bridge);
    expect(within(dialog).getByRole('button', { name: /Against the prior 30 days/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Till bars by' })).toBeInTheDocument();
  });

  it('[REVERT-FAILS] a till answered salesWithheld offers no Draw as, no compare and no grain; it says the sentence', () => {
    paint('till', answered(salesWithheld), { flat: true, graph: 'running' });
    const dialog = screen.getByRole('dialog', { name: 'Through the till' });
    expect(within(dialog).queryByRole('combobox', { name: 'Draw Through the till as' })).toBeNull();
    expect(within(dialog).queryByText(GRAPH_LABEL.running)).toBeNull();
    expect(within(dialog).queryByText(GRAPH_LABEL.bridge)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Against the prior/ })).toBeNull();
    expect(within(dialog).queryByRole('group', { name: 'Till bars by' })).toBeNull();
    expect(within(dialog).getByText(/The till register is written for owners and managers\. Nothing below is claimed\./)).toBeInTheDocument();
  });

  it('[REVERT-FAILS] a till held back from staff (never asked) offers no Draw as, no compare and no grain', () => {
    paint('till', heldBack(), { flat: true });
    const dialog = screen.getByRole('dialog', { name: 'Through the till' });
    expect(within(dialog).queryByRole('combobox', { name: 'Draw Through the till as' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Against the prior/ })).toBeNull();
    expect(within(dialog).queryByRole('group', { name: 'Till bars by' })).toBeNull();
    expect(within(dialog).getByText(failureLine(CATALOGUE.till.register, STAFF))).toBeInTheDocument();
    // The window stays: it heads the card and is the page's, not this register's (r115 reports-7 scope).
    expect(within(dialog).getByRole('group', { name: 'Till window' })).toBeInTheDocument();
  });
});

describe('staff on the sheet', () => {
  it('[REVERT-FAILS] the held till card offers no compare or grain beside its window', () => {
    paint('till', heldBack());
    const card = screen.getByRole('region', { name: 'Through the till' });
    expect(within(card).getByRole('group', { name: 'Till window' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Against the prior/ })).toBeNull();
    expect(within(card).queryByRole('group', { name: 'Till bars by' })).toBeNull();
  });

  it('[REVERT-FAILS] while arranging, a held card has no Draw as and no "no register" caption; its stored drawing is not rewritten', async () => {
    const onGraph = vi.fn();
    paint('till', heldBack(), { arranging: true, graph: 'running', onGraph });
    const card = await screen.findByLabelText('Show instead of Through the till');
    const region = card.closest('section') as HTMLElement;
    expect(within(region).queryByRole('combobox', { name: 'Draw Through the till as' })).toBeNull();
    expect(within(region).queryByText(/no register behind it/)).toBeNull();
    expect(onGraph).not.toHaveBeenCalled();
  });

  it('[REVERT-FAILS] every register that names its readers, held from staff, offers no Draw as full screen', () => {
    const named = ANALYSIS_IDS.filter((id) => CATALOGUE[id].readers !== undefined);
    expect(named.length).toBeGreaterThan(1);
    for (const id of named) {
      const { unmount } = paint(id, heldBack(), { flat: true });
      const dialog = screen.getByRole('dialog', { name: CATALOGUE[id].title });
      expect(within(dialog).queryByRole('combobox', { name: `Draw ${CATALOGUE[id].title} as` })).toBeNull();
      unmount();
    }
  });

  it('the same card, answered for an owner, keeps its Draw as while arranging (control)', async () => {
    paint('till', answered(owner), { arranging: true });
    const card = await screen.findByLabelText('Show instead of Through the till');
    const region = card.closest('section') as HTMLElement;
    fireEvent.focus(region);
    expect(labels(optionsOf(region, 'Through the till'))).toContain(GRAPH_LABEL.running);
  });
});

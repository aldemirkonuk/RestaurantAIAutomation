/**
 * The scorecard, as the second view of /vendors (ADR 0207).
 *
 * One figure a cell; its count, the window before it and the reason a register
 * failed are one tap away in the rows sheet. Rows are ordered by orders until
 * a measure is picked; vendors that cannot score on it stand in their own group
 * under a line that says so. On a phone one measure shows at a time.
 */

import { SkeletonRows } from '../../../../components/mudavym';
import { useMemo, useState } from 'react';
import { SlidingPill } from '../../../../components/mudavym/SlidingPill';
import { Why } from '../../../../components/mudavym/Why';
import { useReflow } from '../../../../lib/mudavym/pageMotion';
import '../vendors.css';
import { EM } from '../pv-format';
import { DocketSheet } from './DocketSheet';
import { WindowChips } from './LedgerCard';
import { SC } from './sc-copy';
import { figureOf, formatsOf, rowsLabel, windowLabel } from './sc-format';
import type { Formats } from './sc-format';
import type { MeasureKey, MeasureResult, VendorScorecard, WindowDays } from './scorecard-types';
import { serverMessage, useRollCall } from './useVendorScorecard';

const COLUMNS = SC.roll.columns;

type SortKey = 'deliveries' | MeasureKey;

/**
 * A comparable number for a scored cell; null when it cannot be ranked. Only an
 * ANSWERED measure ranks — under five records it is `too_few` and has no value
 * (question 2: "5 everywhere", credits included).
 */
function rankOf(m: MeasureResult): number | null {
  if (m.outcome !== 'answered' || m.value === null) return null;
  // Faster replies first; every other measure, the higher share first.
  return m.key === 'replyTime' ? -m.value : m.value;
}

function measureOf(v: VendorScorecard, key: MeasureKey): MeasureResult {
  return v.measures.find((m) => m.key === key) as MeasureResult;
}

function Cell({
  v,
  m,
  f,
  shown,
}: {
  v: VendorScorecard;
  m: MeasureResult;
  f: Formats;
  /** On a phone, whether this is the measure picked. */
  shown: boolean;
}) {
  const fig = figureOf(m.key, m, f);
  // "too few  3 of 5" says the same thing twice in a narrow cell; the count alone stays.
  const text = m.outcome === 'too_few' && fig.small ? fig.small : fig.big;
  return (
    <div
      role="cell"
      data-on={shown}
      data-measure={m.key}
      title={[fig.big, fig.small, m.reason ?? m.priorSentence].filter(Boolean).join(' · ')}
      data-testid={`rc-cell-${v.providerId}-${m.key}`}
      data-scored={fig.scored ? '' : undefined}
      data-failed={m.outcome === 'could_not_read' ? '' : undefined}
      className="rc-cell"
    >
      {m.outcome === 'too_few' && m.sample === 0 ? EM : text}
    </div>
  );
}

export function RollCall() {
  const [days, setDays] = useState<WindowDays>(90);
  const [sort, setSort] = useState<SortKey>('deliveries');
  const [open, setOpen] = useState<{
    id: string;
    name: string;
    measure: MeasureKey;
  } | null>(null);
  const q = useRollCall(days);
  const f = formatsOf(q.data?.house);

  const groups = useMemo(() => {
    const vendors = q.data?.vendors ?? [];
    if (sort === 'deliveries') return { scored: vendors, refused: [] as VendorScorecard[] };
    const scored = vendors.filter((v) => rankOf(measureOf(v, sort)) !== null);
    const refused = vendors.filter((v) => rankOf(measureOf(v, sort)) === null);
    scored.sort((a, b) => (rankOf(measureOf(b, sort)) as number) - (rankOf(measureOf(a, sort)) as number));
    return { scored, refused };
  }, [q.data, sort]);

  const unread = useMemo(
    () =>
      COLUMNS.map((c) => {
        const failed = (q.data?.vendors ?? []).map((v) => measureOf(v, c.key)).filter((m) => m?.outcome === 'could_not_read');
        return { label: c.label, count: failed.length, reasons: [...new Set(failed.map((m) => m.reason).filter((r): r is string => !!r))] };
      }).filter((u) => u.count > 0),
    [q.data],
  );

  const sortLabel = sort === 'deliveries' ? null : COLUMNS.find((c) => c.key === sort)?.label;

  const onPhone: MeasureKey = sort === 'deliveries' ? 'onTime' : sort;
  const body = useReflow<HTMLDivElement>([...groups.scored, ...groups.refused].map((v) => v.providerId).join('|'));

  const row = (v: VendorScorecard) => (
    // One control a row. A press on a figure opens the sheet on that figure; the
    // sheet switches between all five.
    <div
      role="row"
      key={v.providerId}
      data-key={v.providerId}
      className="rc-row rc-row--open"
      data-testid={`rc-row-${v.providerId}`}
      onClick={(e) =>
        setOpen({
          id: v.providerId,
          name: v.providerName,
          measure:
            ((e.target as HTMLElement).closest('[data-measure]')?.getAttribute('data-measure') as MeasureKey | null) ??
            onPhone,
        })
      }
    >
      <div role="rowheader" className="rc-vendor">
        <button type="button" className="rc-open">
          {v.providerName}
          <small>{v.quiet ? SC.roll.vendorQuiet(v.window.days) : rowsLabel(measureOf(v, 'onTime'))}</small>
        </button>
      </div>
      {COLUMNS.map((c) => (
        <Cell
          key={c.key}
          v={v}
          m={measureOf(v, c.key)}
          f={f}
          shown={c.key === onPhone}
        />
      ))}
    </div>
  );

  return (
    <section data-testid="roll-call">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" style={{ margin: '0 0 12px' }}>
        <WindowChips value={days} onChange={setDays} />
        {q.data && (
          <span className="pv-quiet" style={{ fontSize: 12 }}>
            {windowLabel(q.data.window.from, q.data.window.to, f)}
          </span>
        )}
      </div>

      {q.isError ? (
        <p role="alert" className="pv-note pv-note--bad">
          <span>
            {serverMessage(q.error, SC.roll.readFailed)} {SC.roll.readFailedTail}
          </span>
        </p>
      ) : !q.data ? (
        <div className="rc-wait mdv-sk" aria-busy="true">
          <span className="sr-only" role="status">{SC.roll.reading}</span>
          <SkeletonRows rows={10} />
        </div>
      ) : q.data.vendors.length === 0 ? (
        <p data-testid="rc-empty" className="pv-note">
          {SC.roll.empty}
        </p>
      ) : (
        <>
          <div className="rc-pick">
            <SlidingPill<MeasureKey>
              ariaLabel="Measure"
              value={onPhone}
              onChange={setSort}
              options={COLUMNS.map((c) => ({ value: c.key, label: c.short }))}
            />
          </div>
          {/* Why a figure is missing is said, not left to a hover a phone does not have. */}
          {unread.map((u) => (
            <p key={u.label} role="status" data-testid="rc-unread" className="pv-note pv-note--bad" style={{ margin: '0 0 12px' }}>
              <span>{SC.roll.unread(u.label, u.count, q.data.vendors.length, u.reasons)}</span>
            </p>
          ))}
          <div role="table" aria-label={SC.roll.tableLabel(days)}>
            <div role="row" className="rc-row rc-head">
              <div role="columnheader">
                <button
                  type="button"
                  className="rc-sort"
                  aria-pressed={sort === 'deliveries'}
                  title={SC.roll.vendorRule(days)}
                  onClick={() => setSort('deliveries')}
                >
                  {SC.roll.vendor}
                </button>
              </div>
              {COLUMNS.map((c) => (
                <div role="columnheader" key={c.key}>
                  <button
                    type="button"
                    className="rc-sort"
                    aria-pressed={sort === c.key}
                    title={c.rule}
                    onClick={() => setSort(c.key)}
                  >
                    {c.label}
                  </button>
                </div>
              ))}
            </div>
            <div role="rowgroup" ref={body}>
              {groups.scored.map(row)}
              {groups.refused.length > 0 && (
                <div role="row" data-testid="rc-refused-rule" className="rc-refused">
                  <span role="cell">{SC.roll.refused(groups.refused.length, sortLabel ?? '')}</span>
                </div>
              )}
              {groups.refused.map(row)}
            </div>
          </div>
          <Why label={SC.ledger.howScored}>
            <p>{SC.ledger.howScoredBody}</p>
            <ul style={{ margin: '12px 0', padding: '0 0 0 18px', listStyle: 'disc' }}>
              {COLUMNS.map((c) => (
                <li key={c.key}>
                  {c.label}: {c.rule}
                </li>
              ))}
            </ul>
            <p>{sortLabel ? SC.roll.orderedByMeasure(sortLabel) : SC.roll.orderedByOrders}</p>
            <p style={{ marginTop: 12 }}>{SC.roll.footListed}</p>
            <p style={{ marginTop: 12 }}>{SC.roll.footTone}</p>
            <p data-testid="rc-alerting" style={{ marginTop: 12 }}>
              {q.data.alerting.sentence}
            </p>
          </Why>
        </>
      )}

      {open && (
        <DocketSheet
          providerId={open.id}
          providerName={open.name}
          days={days}
          measure={open.measure}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

export default RollCall;

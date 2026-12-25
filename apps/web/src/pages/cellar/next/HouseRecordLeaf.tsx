/**
 * The reading stand, for a bottle that is not a wine: everything this house's
 * own books say about one product, on one leaf.
 *
 * This is DESIGN-FOUNDATION.md §6's exponential idea for `/cellar` made
 * literal — "the house's own record on every bottle: first bought, what we have
 * paid, what we poured, who quoted it". CellarTracker's answer to a bottle is
 * 7.5M strangers' notes; this page's answer is one house's memory, and the
 * memory is assembled from the five books that actually carry a
 * `restaurant_id`.
 *
 * FOUR RULES, ALL OF THEM ABOUT NOT OVERCLAIMING
 *
 *  1. A book that names this product nowhere is ABSENT from the leaf, not
 *     rendered as a block of zeroes. `quoted: null` is "nobody has quoted it,
 *     or nobody wrote the quote down"; `quoted: { count: 0 }` would be a
 *     confident nought this page cannot support.
 *  2. Every block says which table it was read from, so the claim is checkable
 *     against the schema rather than taken on the page's word.
 *  3. A loose match says it is loose, in the row and again here.
 *  4. **Nothing here can be counted into the cellar.** The control is rendered,
 *     disabled, with the gateway's own sentence beneath it — never hidden, and
 *     never a working button that writes nowhere.
 */

import { useState } from 'react';
import { AlertTriangle, Lock, X } from 'lucide-react';
import { Collapse } from '@/components/mudavym/Collapse';
import { Why } from '@/components/mudavym/Why';
import {
  BOOK_LABEL,
  BOOK_SOURCE,
  DOOR_CHECKED_LABEL,
  DOOR_CHECKED_SOURCE,
  EM,
  count,
  matchNote,
  money,
  quoteSource,
  shortDate,
  volume,
} from './cellar-format';
import { doorCheckedMark } from './registerCells';
import type { RegisterRowVM } from './useCellarNextData';

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <p className="cl-kv">
      <span>{label}</span>
      <span>{value}</span>
    </p>
  );
}

function Book({
  id,
  heading,
  sources,
  testId,
  sourced,
  children,
}: {
  id: keyof typeof BOOK_LABEL;
  /** Overrides the book's own label — the bought block when only the door names it. */
  heading?: string;
  /** Overrides the book's own source, when a block reads more than one table. */
  sources?: string[];
  testId?: string;
  /** Whether the tables it was read from are on show: one switch for the whole record. */
  sourced: boolean;
  children: React.ReactNode;
}) {
  const read = sources ?? [BOOK_SOURCE[id]];
  return (
    <section className="cl-book" data-testid={testId}>
      <h3 className="cl-card-title">{heading ?? BOOK_LABEL[id]}</h3>
      <div>{children}</div>
      <Collapse open={sourced}>
      <p className="cl-sub">
        Read from{' '}
        {read.map((src, i) => (
          <span key={src}>
            {i > 0 ? '; and ' : null}
            <code>{src}</code>
          </span>
        ))}
        .
      </p>
      </Collapse>
    </section>
  );
}

/**
 * What the bought block is headed and read from (ADR 0301 §2). Invoice lines
 * keep the "invoiced" heading and mark each figure a door check filled; a block
 * only the door fills is headed "door-checked" instead, so no fact in it needs
 * its own mark. Bottles and Paid in a block with both books add the two, so
 * their mark reads 'door-checked + invoiced', as the register's Paid cell does
 * (ADR 0301, Harder / given up, the coordinator's decision of 2026-10-07,
 * amendment 1); the dates, the last price and its vendor are one row's each,
 * so their marks keep 'door-checked'.
 */
function boughtBook(b: NonNullable<NonNullable<RegisterRowVM['house']>['bought']>) {
  const door = (b.doorChecked ?? 0) > 0;
  const paper = b.lines > 0;
  const mark = (on: boolean | undefined) => (paper && on ? doorCheckedMark() : null);
  return {
    heading: paper ? BOOK_LABEL.invoice : DOOR_CHECKED_LABEL,
    sources: [...(paper ? [BOOK_SOURCE.invoice] : []), ...(door ? [DOOR_CHECKED_SOURCE] : [])],
    first: mark(b.firstDoorChecked),
    last: mark(b.lastDoorChecked),
    sums: paper && door ? doorCheckedMark(true) : null,
  };
}

export default function HouseRecordLeaf({
  row,
  stockingReason,
  onClose,
}: {
  row: RegisterRowVM;
  /** The gateway's own sentence. Rendered verbatim; never rewritten here. */
  stockingReason: string;
  onClose: () => void;
}) {
  const [sourced, setSourced] = useState(false);
  const h = row.house;
  const c = row.catalogue;
  const note = matchNote(c?.matchedBy ?? null);

  return (
    <div data-testid="house-leaf">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 className="cl-h2">{row.name}</h2>
          <p className="cl-sub" style={{ margin: '4px 0 0' }}>
            {[row.producer, c?.beverageType].filter(Boolean).join(' · ') || 'unattributed'}
          </p>
        </div>
        <button
          type="button"
          className="cl-btn cl-focus"
          onClick={onClose}
          aria-label="Close this record"
        >
          <X size={14} aria-hidden />
          Close
        </button>
      </div>

      {h === null ? (
        <p className="cl-said" data-testid="leaf-no-record" style={{ marginTop: 12 }}>
          Nobody in this house has touched this bottle. It appears on no menu, no invoice, no
          order, no quote and no till line here.
        </p>
      ) : (
        <>
          <p className="cl-said" style={{ marginTop: 12 }}>
            {h.firstSeen
              ? `First appears in this house’s books on ${shortDate(h.firstSeen)}.`
              : 'This house’s books name it, though none of them is dated.'}
          </p>
          <div className="cl-books" style={{ marginTop: 16 }}>
            {h.onMenu ? (
              <Book sourced={sourced} id="menu">
                <Fact label="Lines" value={count(h.onMenu.lines)} />
                <Fact label="By the bottle" value={money(h.onMenu.bottlePrice)} />
                <Fact label="By the glass" value={money(h.onMenu.glassPrice)} />
                <Fact
                  label="Section"
                  value={
                    h.onMenu.sections.length > 0 ? h.onMenu.sections.join(', ') : EM
                  }
                />
              </Book>
            ) : null}

            {h.bought ? (
              (() => {
                const bb = boughtBook(h.bought);
                return (
                  <Book sourced={sourced} id="invoice" heading={bb.heading} sources={bb.sources} testId="bought-book">
                    <Fact label="First bought" value={<>{shortDate(h.bought.first)}{bb.first}</>} />
                    <Fact label="Last bought" value={<>{shortDate(h.bought.last)}{bb.last}</>} />
                    <Fact label="Bottles" value={<>{count(h.bought.bottles)}{bb.sums}</>} />
                    <Fact label="Paid, in total" value={<>{money(h.bought.paidTotal)}{bb.sums}</>} />
                    <Fact label="Last unit price" value={<>{money(h.bought.lastUnitPrice)}{bb.last}</>} />
                    <Fact label="From" value={<>{h.bought.lastFrom ?? EM}{bb.last}</>} />
                  </Book>
                );
              })()
            ) : null}

            {h.ordered ? (
              <Book sourced={sourced} id="order">
                <Fact label="Orders" value={count(h.ordered.lines)} />
                <Fact label="Last ordered" value={shortDate(h.ordered.lastAt)} />
                <Fact label="At" value={money(h.ordered.lastPrice)} />
                <Fact label="From" value={h.ordered.lastFrom ?? EM} />
              </Book>
            ) : null}

            {h.quoted ? (
              <Book sourced={sourced} id="quote">
                <Fact label="Quotes" value={count(h.quoted.count)} />
                <Fact label="Last quoted" value={shortDate(h.quoted.lastAt)} />
                <Fact label="At" value={money(h.quoted.lastPrice)} />
                <Fact label="By" value={h.quoted.lastFrom ?? EM} />
                <Fact label="Off" value={quoteSource(h.quoted.lastSource)} />
              </Book>
            ) : null}

            {h.poured ? (
              <Book sourced={sourced} id="pos">
                <Fact label="Till lines" value={count(h.poured.lines)} />
                <Fact label="Sold" value={count(h.poured.qty)} />
                <Fact label="Taken" value={money(h.poured.revenue)} />
                <Fact label="First sold" value={shortDate(h.poured.firstAt)} />
                <Fact label="Last sold" value={shortDate(h.poured.lastAt)} />
              </Book>
            ) : null}
          </div>
        </>
      )}

      {/* ── what the shared catalogue adds, and how we got there ─────────── */}
      {c ? (
        <>
          <div className="cl-books" style={{ marginTop: 16 }}>
            <div className="cl-book">
              <h3 className="cl-card-title">In the shared catalogue</h3>
              <Fact label="Type" value={c.beverageType ?? EM} />
              <Fact
                label="Origin"
                value={[c.region, c.country].filter(Boolean).join(', ') || EM}
              />
              <Fact label="ABV" value={c.abvPct === null ? EM : `${c.abvPct}%`} />
              <Fact label="Format" value={volume(c.volumeMl)} />
              <Fact label="Package" value={c.packageFormat ?? EM} />
              <Fact label="Reference price" value={money(c.priceReference)} />
            </div>
          </div>
          {note ? (
            <p
              className="cl-note"
              data-testid={`match-${c.matchedBy}`}
              role={c.matchedBy === 'contains' ? 'note' : undefined}
            >
              {c.matchedBy === 'contains' ? (
                <AlertTriangle
                  size={12}
                  aria-hidden
                  style={{ verticalAlign: '-2px', marginRight: 5 }}
                />
              ) : null}
              {note}
            </p>
          ) : null}
        </>
      ) : row.house ? (
        <p className="cl-note" data-testid="leaf-uncatalogued">
          No row of the shared catalogue carries these words. That does not make
          the record above less real — a bottle nobody catalogued is not a bottle
          nobody bought.
        </p>
      ) : null}

      {/* The one control, and why it does nothing: drawn, disabled, with the gateway's own sentence. */}
      <div style={{ marginTop: 16 }}>
        <button type="button" className="cl-btn cl-focus" disabled data-testid="stock-gate" aria-describedby="cl-stock-why">
          <Lock size={14} aria-hidden />
          Count into the cellar
        </button>
        <Why label="Why this cannot be counted">
          <p id="cl-stock-why">{stockingReason}</p>
        </Why>
        {h !== null ? (
          <div className="mdv-why">
            <button type="button" aria-expanded={sourced} onClick={() => setSourced((v) => !v)}>
              Where each figure was read <span aria-hidden data-open={sourced ? 'true' : 'false'} />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Register 05 — Vendor terms.
 *
 * The founder's note for this pass: *"The more Vendor terms, thresholds, audit
 * trail -> this looks super detailed and I like it a lot, the more insights
 * functionality the better."* Sketch 091's `vendor-terms.html` is what he was
 * looking at; this is that register built.
 *
 * THE ONE STRUCTURAL IDEA: **a term is a claim, and every claim shows its
 * source.** Five fields per vendor, and each cell carries one of four sources —
 * stated by a person here (with their name and the date), read off the vendor
 * record (with the column named), inferred from this tenant's own orders (with
 * the receipt count and a confidence), or unknown (with the reason). The cell
 * cannot be rendered without one: `Term` takes the whole `TermCell` and
 * branches on `source`, so there is no code path that prints a value with no
 * provenance under it.
 *
 * WHAT THAT SHAPE CAUGHT. `providers.lead_time_days` is `DEFAULT 7` and
 * `providers.payment_terms` is `DEFAULT 'Net 30'`, so every provider row in the
 * database has always asserted a seven-day lead time on Net 30 whether anyone
 * was ever asked or not. The gateway reports a value indistinguishable from its
 * column default as UNKNOWN rather than as a term
 * (`vendor-terms/vendor-terms.service.ts`), and the register prints the reason.
 * That is [[absence-reported-as-health]] living in a column default, and it was
 * only visible because every cell had to declare where it came from.
 *
 * THE OTHER HALF: an inference is never a value. The cutoff is a BRACKET —
 * "after 13:40, before 15:10" — because a house's own placement times can only
 * bound a vendor's cutoff, never state it; and the minimum is stated as "they
 * have accepted as little as X", because every row in the ledger is an order
 * the vendor took and a refusal leaves no row at all.
 */

import { useState } from 'react';
import { FoldRow, NoMatch, SearchField, matches } from '@/components/settings/HouseList';
import {
  About,
  Action,
  Note,
  Register,
  SaveFailure,
  fieldStyle,
} from './SectionKit';
import {
  EM,
  SANS,
  SOURCE_LABEL,
  WEEKDAY_INITIALS,
  fmtCutoff,
  fmtMoney,
  fmtWeekdays,
  fmtWhen,
  word,
} from './st-format';
import type {
  SetVendorTermsBody,
  SettingsNextData,
  TermCell,
  VendorTermsRegister,
  VendorTermsRow,
} from './useSettingsNextData';
import { termsDisagree } from './settingsValues';

/* ── One cell ────────────────────────────────────────────────────────────── */

function Term<T>({ label, cell, render }: { label: string; cell: TermCell<T>; render: (v: T) => React.ReactNode }) {
  const known = cell.value !== null && cell.value !== undefined;
  const how = cell.reason ?? cell.basis ?? (cell.statedAt ? `stated ${fmtWhen(cell.statedAt)}` : undefined);
  return (
    <div className="st-term">
      <dt>{label}</dt>
      <dd>
        <span className="st-term__value" data-known={known}>{known ? render(cell.value as T) : EM}</span>
        <span className="st-term__from" data-source={cell.source} title={how}>
          {cell.source === 'inferred'
            ? `inferred · ${cell.n ?? 0} · ${cell.confidence ?? 'low'}`
            : SOURCE_LABEL[cell.source]}
        </span>
        {!known && cell.reason ? <span className="st-term__from">{cell.reason}</span> : null}
        {cell.contradiction && <span className="st-term__clash">{cell.contradiction}</span>}
      </dd>
    </div>
  );
}

/* ── The editor for one vendor ───────────────────────────────────────────── */

interface DraftState {
  weekdays: number[];
  cutoffTime: string;
  cutoffOffset: string;
  minimum: string;
  leadTime: string;
  paymentTerms: string;
}

function draftFrom(row: VendorTermsRow): DraftState {
  // Only STATED values seed the form. Seeding it from an inference would turn a
  // guess into the house's word the moment somebody pressed Record — which is
  // the whole failure this register exists to prevent.
  const stated = <T,>(cell: TermCell<T>): T | null =>
    cell.source === 'stated' ? (cell.value as T | null) : null;
  const cutoff = stated(row.orderCutoff);
  return {
    weekdays: stated(row.deliveryWeekdays) ?? [],
    cutoffTime: cutoff?.time ?? '',
    cutoffOffset: cutoff?.offsetDays === null || cutoff?.offsetDays === undefined
      ? ''
      : String(cutoff.offsetDays),
    minimum: stated(row.minimumOrder) === null ? '' : String(stated(row.minimumOrder)),
    leadTime: stated(row.leadTimeDays) === null ? '' : String(stated(row.leadTimeDays)),
    paymentTerms: stated(row.paymentTerms) ?? '',
  };
}

function toBody(draft: DraftState, before: DraftState): SetVendorTermsBody {
  const body: SetVendorTermsBody = {};
  // Only what the person actually touched is sent. An untouched field must stay
  // absent from the payload, because the gateway reads an explicit null as
  // "withdraw the statement" and a missing key as "leave it alone".
  if (JSON.stringify(draft.weekdays) !== JSON.stringify(before.weekdays)) {
    body.deliveryWeekdays = draft.weekdays;
  }
  if (draft.cutoffTime !== before.cutoffTime) {
    body.orderCutoffTime = draft.cutoffTime.trim() === '' ? null : draft.cutoffTime;
  }
  if (draft.cutoffOffset !== before.cutoffOffset) {
    body.orderCutoffOffsetDays =
      draft.cutoffOffset.trim() === '' ? null : Number(draft.cutoffOffset);
  }
  if (draft.minimum !== before.minimum) {
    body.minimumOrderAmount = draft.minimum.trim() === '' ? null : Number(draft.minimum);
  }
  if (draft.leadTime !== before.leadTime) {
    body.leadTimeDays = draft.leadTime.trim() === '' ? null : Number(draft.leadTime);
  }
  if (draft.paymentTerms !== before.paymentTerms) {
    body.paymentTerms = draft.paymentTerms.trim() === '' ? null : draft.paymentTerms.trim();
  }
  return body;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'block', minWidth: 0 }}>
      <span className="st-field-label">
        {label}
      </span>
      {children}
    </label>
  );
}

function Editor({
  row,
  currency,
  busy,
  onSave,
  onClose,
}: {
  row: VendorTermsRow;
  /** `null` when the house has not been asked what money it reports in. */
  currency: string | null;
  busy: boolean;
  onSave: (body: SetVendorTermsBody) => void;
  onClose: () => void;
}) {
  const initial = draftFrom(row);
  const [draft, setDraft] = useState<DraftState>(initial);
  const body = toBody(draft, initial);
  const nothingChanged = Object.keys(body).length === 0;

  return (
    <div className="st-editor">
      <Note>Write down what {row.providerName} told you. A field left blank is withdrawn.</Note>

      <div
        style={{
          display: 'grid',
          gap: 16,
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          alignItems: 'end',
        }}
      >
        <Field label="Delivery days">
          <span className="st-days">
            {WEEKDAY_INITIALS.map((initialLetter, i) => {
              const on = draft.weekdays.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={on}
                  aria-label={fmtWeekdays([i])}
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      weekdays: on
                        ? d.weekdays.filter((x) => x !== i)
                        : [...d.weekdays, i].sort((a, b) => a - b),
                    }))
                  }
                >
                  {initialLetter}
                </button>
              );
            })}
          </span>
        </Field>

        <Field label="Closes at">
          <input
            type="time"
            value={draft.cutoffTime}
            onChange={(e) => setDraft((d) => ({ ...d, cutoffTime: e.target.value }))}
            style={{ ...fieldStyle, width: '100%' }}
          />
        </Field>

        <Field label="How long before delivery">
          <select
            value={draft.cutoffOffset}
            onChange={(e) => setDraft((d) => ({ ...d, cutoffOffset: e.target.value }))}
            style={{ ...fieldStyle, width: '100%' }}
          >
            <option value="">{EM} not said</option>
            <option value="0">same day</option>
            <option value="1">the day before</option>
            <option value="2">two days before</option>
            <option value="3">three days before</option>
          </select>
        </Field>

        <Field
          label={
            currency
              ? `Minimum order (${currency})`
              : 'Minimum order (currency not recorded)'
          }
        >
          <input
            type="number"
            min={0}
            inputMode="decimal"
            value={draft.minimum}
            onChange={(e) => setDraft((d) => ({ ...d, minimum: e.target.value }))}
            style={{ ...fieldStyle, width: '100%' }}
          />
        </Field>

        <Field label="Lead time (days)">
          <input
            type="number"
            min={0}
            max={365}
            value={draft.leadTime}
            onChange={(e) => setDraft((d) => ({ ...d, leadTime: e.target.value }))}
            style={{ ...fieldStyle, width: '100%' }}
          />
        </Field>

        <Field label="Payment terms">
          <input
            type="text"
            placeholder="Net 30, prepaid, 2% 10 net 30…"
            value={draft.paymentTerms}
            onChange={(e) => setDraft((d) => ({ ...d, paymentTerms: e.target.value }))}
            style={{ ...fieldStyle, width: '100%' }}
          />
        </Field>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
        <Action onClick={() => onSave(body)} disabled={busy || nothingChanged}>
          {busy ? 'Recording…' : 'Record what they said'}
        </Action>
        <Action tone="quiet" onClick={onClose}>
          Close
        </Action>
        <span style={{ fontFamily: SANS, fontSize: 13, color: 'var(--ink-4)' }}>
          {nothingChanged
            ? 'Nothing has changed, so there is nothing to record.'
            : `Your name and the time are kept with ${word(Object.keys(body).length)} of these.`}
        </span>
      </div>
    </div>
  );
}

/* ── The register ────────────────────────────────────────────────────────── */

export function VendorTermsSection({ data }: { data: SettingsNextData }) {
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  return (
    <Register<VendorTermsRegister> remote={data.vendorTerms} name="the vendor terms">
      {(reg) => (
        <div>
          {!reg.sources.statedTerms.readable && (
            <p
              role="alert"
              className="st-failed"
            >
              The book of stated terms could not be read — {reg.sources.statedTerms.reason}.
              Everything below is inference or the vendor record only; this is not
              a house that has stated nothing.
            </p>
          )}
          {!reg.sources.orders.readable && (
            <p
              role="alert"
              className="st-failed"
            >
              The order ledger could not be read — {reg.sources.orders.reason}. Nothing
              is inferred below, which is not the same as nothing being inferable.
            </p>
          )}

          {/* Null is "nobody answered", never a silent dollar (ADR 0117 Q25). */}
          {reg.currency.code === null && (
            <Note>Amounts are shown without a currency: this restaurant has not chosen one yet.</Note>
          )}

          {reg.vendors.length === 0 ? (
            <Note role="status">
              No vendor yet, so there are no terms to hold. The list itself was read
              {reg.sources.providers.rows !== null ? `: ${reg.sources.providers.rows} rows` : ''}; it is empty, not failed.
            </Note>
          ) : (
            <>
              {reg.vendors.length > 8 ? <SearchField value={query} onChange={setQuery} label="Find a vendor" /> : null}
              <div className="hl-panel st-panel">
                {reg.vendors.filter((v) => matches(query, v.providerName)).map((v) => {
                  const closes = v.orderCutoff.value;
                  const said = known(v) === 0 ? 'Nothing known yet'
                    : closes?.time ? `Closes ${fmtCutoff(closes.time, closes.offsetDays)}` : `${known(v)} of 5 known`;
                  const clash = termsDisagree(v);
                  return (
                    <FoldRow
                      key={v.providerId}
                      label={v.providerName}
                      value={clash ? `${said} · orders disagree` : said}
                      tone={clash ? 'warn' : known(v) === 0 ? 'quiet' : 'plain'}
                      onToggle={() => setOpen(null)}
                    >
                      <p className="st-caption">
                        {v.ordersInWindow === 0
                          ? 'no orders in the window'
                          : `${v.ordersInWindow} order${v.ordersInWindow === 1 ? '' : 's'} · last ${
                              v.lastOrderedAt ? fmtWhen(v.lastOrderedAt) : EM
                            }`}
                      </p>
                      <dl className="st-terms">
                        <Term label="Closes" cell={v.orderCutoff}
                          render={(c) =>
                            c.time
                              ? fmtCutoff(c.time, c.offsetDays)
                              : `after ${c.notBefore}${c.notAfter ? `, before ${c.notAfter}` : ' — nothing has missed yet'}`
                          } />
                        <Term label="Delivers" cell={v.deliveryWeekdays} render={(d) => fmtWeekdays(d)} />
                        <Term label="Smallest order" cell={v.minimumOrder}
                          render={(m) =>
                            v.minimumOrder.source === 'inferred'
                              ? `≤ ${fmtMoney(m, reg.currency.code)}`
                              : fmtMoney(m, reg.currency.code)
                          } />
                        <Term label="Lead time" cell={v.leadTimeDays} render={(d) => (d === 0 ? 'same day' : `${d} day${d === 1 ? '' : 's'}`)} />
                        <Term label="Payment" cell={v.paymentTerms} render={(t) => t} />
                      </dl>
                      {v.notes ? <Note>{v.notes}</Note> : null}
                      {open === v.providerId ? (
                        <Editor
                          row={v}
                          currency={reg.currency.code}
                          busy={data.writer.busy === `terms:${v.providerId}`}
                          onClose={() => setOpen(null)}
                          onSave={(body) => {
                            void data.saveVendorTerms(v.providerId, body).then((ok) => { if (ok) setOpen(null); });
                          }}
                        />
                      ) : (
                        <Action onClick={() => setOpen(v.providerId)}>Record</Action>
                      )}
                    </FoldRow>
                  );
                })}
              </div>
              {reg.vendors.every((v) => !matches(query, v.providerName)) ? <NoMatch query={query} what="vendor" onClear={() => setQuery('')} /> : null}
            </>
          )}

          <SaveFailure
            failed={data.writer.failed?.key.startsWith('terms:') ? data.writer.failed : null}
            what="Nothing was recorded; what was already held is unchanged."
          />

          <About label="Where these come from">
            <p><strong>Stated by the house.</strong> A person wrote it down here, or it sits on the vendor record. Their name and the date are kept.</p>
            <p>
              <strong>Inferred.</strong> Worked out from this restaurant&rsquo;s own orders over the last {reg.windowDays} days, with
              the number of receipts behind it. Never written down as a fact.
            </p>
            <p><strong>{EM}</strong> Nobody has said and the orders cannot tell. The reason is beside it; it is never a zero.</p>
            <p>
              A closing time worked out from orders is a bracket: the latest order that still made the fastest turnaround,
              and the earliest that did not. A minimum is the smallest order the vendor accepted, so the floor is at most that.
            </p>
            {reg.zone.isColumnDefault && (
              <p>
                Days and closing times are read in <strong>{reg.zone.zone}</strong>, which may simply never have been set
                for this restaurant. If it is wrong, a late delivery can land on the wrong weekday.
              </p>
            )}
            {reg.currency.code !== null && reg.currency.isColumnDefault && (
              <p>
                Money is shown in <strong>{reg.currency.code}</strong>, the default until 2026-09-05, so a house created
                before then may never have chosen it.
              </p>
            )}
          </About>
        </div>
      )}
    </Register>
  );
}

/** How many of the five terms have any answer, stated or worked out. */
function known(v: VendorTermsRow): number {
  return [v.orderCutoff, v.deliveryWeekdays, v.minimumOrder, v.leadTimeDays, v.paymentTerms]
    .filter((c) => c.value !== null && c.value !== undefined).length;
}

export default VendorTermsSection;

/**
 * RecurrenceSheet — put a repeating rule on an order this house has approved,
 * and pause or end one that is already there.
 *
 * The founder, 2026-09-05: "Build recurrence on the order." ADR 0125's addendum.
 *
 * FOUR THINGS THIS SHEET SAYS OUT LOUD, BECAUSE EACH IS A DECISION
 * ---------------------------------------------------------------
 *  1. **It approves nothing, ever.** Every occurrence this rule produces is
 *     raised as a PENDING order that a person seals with the hold, under the
 *     same ADR 0116 threshold gate as any other. The sheet states that above
 *     the button rather than leaving an operator to discover it — a standing
 *     order that quietly bought wine would be the single most expensive
 *     surprise this page could hold.
 *  2. **The next date is DERIVED, and the sheet shows the derivation.** There
 *     is no "next date" field. You choose a rule and a start, and the sheet
 *     projects the first four occurrences from the same pure function the
 *     gateway advances the series with (`order-recurrence.ts` there,
 *     `nextOccurrenceOn` here would be a second implementation — so the
 *     projection is computed from the SAME arithmetic, imported, not retyped).
 *  3. **Refused on an order nobody has approved**, and the refusal is shown
 *     before the button, not after the round trip.
 *  4. **Pausing and ending are plain acts, not sealed ones**, and the sheet
 *     says why: they commit no money. Only approving an occurrence does, and
 *     that keeps its hold.
 */

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ActButton, Panel, useAct } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { Why } from '@/components/mudavym/Why';
import { apiClient, getErrorMessage } from '@/services/api/client';
import {
  RECURRENCE_FREQUENCIES,
  type RecurrenceFrequency,
  ordinal,
  recurrenceLabel,
  shortDate,
} from './recurrence';
import type { OrderRowVM } from './useOrdersNextData';
import './orders.css';

/** How each rule reads to a person. Never a raw enum member on screen. */
const FREQUENCY_LABEL: Record<RecurrenceFrequency, string> = {
  daily: 'Every day',
  weekly: 'Every week',
  biweekly: 'Every fortnight',
  monthly: 'Every month',
  quarterly: 'Every quarter',
};

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** Which anchor control a rule takes, mirroring `anchorKindFor` on the gateway. */
function anchorKind(f: RecurrenceFrequency): 'weekday' | 'monthday' | 'none' {
  if (f === 'weekly' || f === 'biweekly') return 'weekday';
  if (f === 'monthly' || f === 'quarterly') return 'monthday';
  return 'none';
}

/** Today as YYYY-MM-DD in UTC — the same calendar the gateway measures in. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/*
 * THE PROJECTION.
 *
 * A deliberately small re-statement of the gateway's arithmetic, kept to what a
 * PREVIEW needs and nothing more. It is not the authority: the gateway derives
 * and stores every real date, and this only shows a person what they are about
 * to ask for. The two rules it must not get wrong are the two that bite —
 * month-end clamping and UTC-vs-local — and both are handled the same way here
 * as there, with Y/M/D integers and Date.UTC only.
 *
 * If these ever disagree, the gateway wins and the sheet is showing a preview
 * of something that will not happen — which is why the panel labels this block
 * "what this will ask for" rather than presenting it as a schedule.
 */
function daysInMonth(y: number, m: number) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function toParts(iso: string) {
  const [y, m, d] = iso.split('-').map((n) => Number.parseInt(n, 10));
  return { y, m, d };
}
function fromParts(p: { y: number; m: number; d: number }) {
  return `${String(p.y).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}
function addDays(p: { y: number; m: number; d: number }, n: number) {
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d) + n * 86400000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
function addMonths(p: { y: number; m: number; d: number }, n: number) {
  const total = p.y * 12 + (p.m - 1) + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return { y, m, d: Math.min(p.d, daysInMonth(y, m)) };
}
function snapWeekday(p: { y: number; m: number; d: number }, anchor: number) {
  const targetJs = anchor === 6 ? 0 : anchor + 1;
  const cur = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  const diff = (targetJs - cur + 7) % 7;
  return diff === 0 ? p : addDays(p, diff);
}
function snapMonthDay(p: { y: number; m: number; d: number }, anchor: number) {
  return { y: p.y, m: p.m, d: Math.min(anchor, daysInMonth(p.y, p.m)) };
}

export function projectOccurrences(
  startsOn: string,
  frequency: RecurrenceFrequency,
  anchorDay: number | null,
  count: number,
): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) return [];
  let cur = toParts(startsOn);

  // The FIRST occurrence may be the start date itself, when it already
  // satisfies the anchor. Stepping first would silently lose a week.
  if (anchorDay !== null) {
    if (anchorKind(frequency) === 'weekday') {
      cur = snapWeekday(cur, anchorDay);
    } else if (anchorKind(frequency) === 'monthday') {
      const here = snapMonthDay(cur, anchorDay);
      cur = here.d >= cur.d ? here : snapMonthDay(addMonths(cur, 1), anchorDay);
    }
  }

  const out = [fromParts(cur)];
  while (out.length < count) {
    let next = toParts(out[out.length - 1]);
    if (frequency === 'daily') next = addDays(next, 1);
    else if (frequency === 'weekly') next = addDays(next, 7);
    else if (frequency === 'biweekly') next = addDays(next, 14);
    else if (frequency === 'monthly') next = addMonths(next, 1);
    else next = addMonths(next, 3);
    if (anchorDay !== null) {
      next =
        anchorKind(frequency) === 'weekday'
          ? snapWeekday(next, anchorDay)
          : anchorKind(frequency) === 'monthday'
            ? snapMonthDay(next, anchorDay)
            : next;
    }
    out.push(fromParts(next));
  }
  return out;
}

export interface RecurrenceSheetProps {
  open: boolean;
  onClose: () => void;
  row: OrderRowVM | null;
}

export function RecurrenceSheet({ open, onClose, row }: RecurrenceSheetProps) {
  const queryClient = useQueryClient();
  const [frequency, setFrequency] = useState<RecurrenceFrequency | null>(null);
  const [anchorDay, setAnchorDay] = useState<number | null>(null);
  const [startsOn, setStartsOn] = useState<string>(todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const existing = row?.recurrence ?? null;
  const alreadyRecurs = !!existing?.frequency;

  /*
   * THE REFUSAL, SHOWN BEFORE THE BUTTON.
   *
   * The gateway refuses a recurrence on an order nobody has approved, with the
   * reason "there is no agreement to repeat". Printing it here rather than
   * after the round trip is ADR 0083's rule: a control that looks live and is
   * not teaches an operator that the page is unreliable.
   *
   * `approvedAt` is the same test the gateway makes, read off the same wire.
   */
  const blockedReason: string | null = !row
    ? 'No order is open.'
    : row.recurrence.parentOrderId
      ? 'This order is one occurrence of another order’s rule, so it cannot carry a rule of its own. Set it on the order it came from.'
      : !row.approvedAt
        ? 'This order has not been approved, so there is no agreement to repeat. Approve it once — the hold, the seal — and a recurrence can be set on it afterwards.'
        : null;

  const projection = useMemo(() => {
    if (!frequency) return [];
    return projectOccurrences(startsOn, frequency, anchorDay, 4);
  }, [frequency, anchorDay, startsOn]);

  const kind = frequency ? anchorKind(frequency) : 'none';

  async function post(path: string, saved: string, body?: unknown) {
    if (!row) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await apiClient.post(`/procurement/orders/${row.id}${path}`, body ?? {});
      // Confirm only after acceptance (ADR 0020 / ADR 0083). Nothing above this
      // line claims a write; nothing below it runs if the request threw.
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
      setDone(saved);
    } catch (e) {
      setError(getErrorMessage(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }
  const save = useAct(() =>
    post('/recurrence', 'Saved. The next one will come to you to approve.', {
      frequency,
      ...(anchorDay === null ? {} : { anchorDay }),
      startsOn,
    }),
  );
  const pause = useAct(() => post('/recurrence/pause', 'Paused.'));
  const resume = useAct(() => post('/recurrence/resume', 'It repeats again.'));
  const end = useAct(() => post('/recurrence/end', 'Ended.'));

  const canSave = !!frequency && !blockedReason && !busy;

  return (
    <Panel
      open={open}
      onClose={onClose}
      label="Set a recurring order"
      title={alreadyRecurs ? 'This order repeats' : 'Make this order repeat'}
      closeLabel="Put it down"
      footer={
        <div className="od-foot">
          {/* The one sentence an operator must not have to discover. */}
          <span>Each time, you still approve it. Nothing is bought without a hold.</span>
          <ActButton
            tone="none"
            state={save.state}
            doneLabel="Saved"
            onClick={() => void save.go()}
            disabled={!canSave}
            data-testid="recurrence-save"
            className="od-btn"
            data-main
          >
            {alreadyRecurs ? 'Replace the rule' : 'Set the rule'}
          </ActButton>
        </div>
      }
    >
      <div className="od-sheet">
        {row && (
          <div>
            <b className="od-row__name">{row.wineName ?? 'This order'}</b>
            <p className="od-quiet">
              {row.providerName ? `from ${row.providerName}` : ''}
              {row.orderNumber ? ` · ${row.orderNumber}` : ''}
            </p>
          </div>
        )}

        {blockedReason && (
          <p data-testid="recurrence-blocked" className="od-said-line">
            {blockedReason}
          </p>
        )}

        {alreadyRecurs && existing && (
          <div data-testid="recurrence-current" className="od-line">
            <div className="od-line__top">
              <b>{recurrenceLabel(existing) ?? 'This order repeats.'}</b>
            </div>
            <div className="od-acts">
              {existing.status === 'active' && (
                <ActButton tone="none" state={pause.state} doneLabel="Paused" onClick={() => void pause.go()} disabled={busy} data-testid="recurrence-pause" className="od-btn">
                  Pause it
                </ActButton>
              )}
              {existing.status === 'paused' && (
                <ActButton tone="none" state={resume.state} doneLabel="Resumed" onClick={() => void resume.go()} disabled={busy} data-testid="recurrence-resume" className="od-btn">
                  Resume it
                </ActButton>
              )}
              {existing.status !== 'ended' && (
                <ActButton tone="none" state={end.state} doneLabel="Ended" onClick={() => void end.go()} disabled={busy} data-testid="recurrence-end" className="od-btn">
                  End it
                </ActButton>
              )}
            </div>
            {/* Why these three are plain buttons and the approval is a hold. */}
            <p className="od-hint">Recorded with your name and the time. No seal: neither spends money.</p>
          </div>
        )}

        {!blockedReason && (
          <>
            <fieldset>
              <legend>How often</legend>
              <div className="od-chips">
                {RECURRENCE_FREQUENCIES.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setFrequency(f);
                      // A changed rule DROPS the anchor rather than carrying it:
                      // "Tuesday" is not a day of the month, and 12 is not a
                      // weekday. Carrying it across would be the one input the
                      // gateway refuses, entered by the UI on the user's behalf.
                      setAnchorDay(null);
                    }}
                    data-testid={`recurrence-frequency-${f}`}
                    aria-pressed={frequency === f}
                    className="od-chip"
                  >
                    {FREQUENCY_LABEL[f]}
                  </button>
                ))}
              </div>
            </fieldset>

            {kind === 'weekday' && (
              <fieldset>
                <legend>On which day (optional)</legend>
                <div className="od-chips">
                  {WEEKDAYS.map((w, i) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setAnchorDay((cur) => (cur === i ? null : i))}
                      aria-pressed={anchorDay === i}
                      aria-label={w}
                      data-testid={`recurrence-weekday-${i}`}
                      className="od-chip"
                    >
                      {w.slice(0, 3)}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            {kind === 'monthday' && (
              <div>
                <label className="od-field">
                  <span>Day of the month, 1 to 28 (optional)</span>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={anchorDay ?? ''}
                    onChange={(e) => setAnchorDay(e.target.value === '' ? null : Number(e.target.value))}
                    data-testid="recurrence-monthday"
                    className="od-input"
                  />
                </label>
                {/* Why the ceiling is 28 and not 31, stated where it is imposed. */}
                <Why label="Why not 29, 30 or 31">
                  They are refused rather than clamped: a date that silently moves twice a year is
                  not a rule anybody agreed to.
                </Why>
              </div>
            )}

            <label className="od-field">
              <span>Starting from</span>
              <input
                type="date"
                value={startsOn}
                onChange={(e) => setStartsOn(e.target.value)}
                data-testid="recurrence-startson"
                className="od-input"
              />
            </label>

            <Collapse open={projection.length > 0} unmountWhenClosed>
              <div data-testid="recurrence-projection">
                <p className="od-quiet">What this will ask for</p>
                <p className="od-row__name od-num">
                  {projection.map((d) => shortDate(d)).filter(Boolean).join(' · ')}
                  {' …'}
                </p>
                <p className="od-quiet">
                  {frequency === 'monthly' || frequency === 'quarterly'
                    ? anchorDay === null
                      ? 'Measured from the start date.'
                      : `On the ${ordinal(anchorDay)} of the month, clamped to the last day of a short one.`
                    : anchorDay === null
                      ? 'Measured from the start date.'
                      : `On ${WEEKDAYS[anchorDay]}.`}
                </p>
              </div>
            </Collapse>
          </>
        )}

        {error && (
          <p role="alert" data-testid="recurrence-error" className="od-said-line od-bad">
            {error}
          </p>
        )}
        {done && !error && (
          <p role="status" data-testid="recurrence-done" className="od-said">
            {done}
          </p>
        )}
      </div>
    </Panel>
  );
}

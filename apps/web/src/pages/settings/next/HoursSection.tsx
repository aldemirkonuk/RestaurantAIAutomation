/**
 * When is this house open? — sketch 109A's graft B, ADR 0149 row 22.
 *
 * The operating-hours editor has had a real GET/PUT since ADR 0093 D1
 * (`restaurants/:id/operating-hours`), but its only Mudavym-era home was the
 * legacy `components/settings/OperatingHoursSection.tsx` — this register did
 * not exist anywhere in `settings/next/`. This ports that component's real
 * behaviour rather than re-deriving it: the same client
 * (`services/api/restaurants.ts`), the same four states kept visibly apart
 * (loading · failed · not set · closed all week), and the same rule that
 * clearing the hours or opening the "set hours" editor never becomes a save
 * by itself — only a deliberate Save does.
 *
 * What direction A drew and this build does NOT have: the hours-from-till
 * proposal (median first/last `pos_checks` check per weekday). That is a new
 * read-time computation with no endpoint anywhere in the gateway (grepped
 * 2026-09-17 — no file under `apps/api-gateway/src` reads `pos_checks` for
 * anything hours-shaped), named in the sketch's own README as a cost shared
 * by all three directions and built by none of them. This register therefore
 * shows a real "not stated" with a manual editor, never an invented proposal
 * — see the settings-build note's not_fixed list.
 *
 * The graft itself — B's day sheet — is here as ONE `Sheet` (ADR 0112: one
 * object, this house's whole week) rather than seven separate overlays, with
 * each day laid out as its own mini-editor inside it. `restaurants.timezone`
 * is read from the same response and printed, but is not edited from this
 * sheet: a person states it in Settings → Time zone (`PUT
 * /settings/time-zone`, ADR 0207 round 3), and that row says where the zone
 * came from (ADR 0304). This row points there rather than repeating it.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import { Sheet } from '@/components/mudavym';
import {
  restaurantsApi,
  WEEKDAYS,
  WEEKDAY_LABELS,
  MAX_RANGES_PER_DAY,
  operatingHoursErrorsFrom,
  type OperatingHours,
  type Weekday } from '@/services/api/restaurants';
import { Action, Note, Register, Row, fieldStyle } from './SectionKit';
import { EM, PROVENANCE_UNKNOWN } from './st-format';
import { hoursOpenCert, hoursTimezoneCert } from './certaintyTally';
import type { SettingsNextData } from './useSettingsNextData';

const EMPTY_WEEK: OperatingHours = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
const DEFAULT_RANGE = { open: '12:00', close: '23:00' };

function cloneWeek(hours: OperatingHours): OperatingHours {
  return WEEKDAYS.reduce((acc, d) => {
    acc[d] = (hours[d] ?? []).map((r) => ({ ...r }));
    return acc;
  }, {} as OperatingHours);
}

/** The week as a person reads it: a day, then its times. */
function Week({ hours }: { hours: OperatingHours }) {
  return (
    <span className="st-week">
      {WEEKDAYS.map((d) => (
        <span key={d} data-closed={(hours[d] ?? []).length === 0}>
          <span>{WEEKDAY_LABELS[d].slice(0, 3)}</span>
          <span>{(hours[d] ?? []).map((r) => `${r.open}–${r.close}`).join(', ') || 'Closed'}</span>
        </span>
      ))}
    </span>
  );
}

function DaySheet({
  restaurantId, initial, onClose, onSaved,
}: {
  restaurantId: string;
  initial: OperatingHours | null;
  onClose: () => void;
  onSaved: (next: OperatingHours | null, timezone: string | null) => void;
}) {
  const [draft, setDraft] = useState<OperatingHours>(initial ? cloneWeek(initial) : cloneWeek(EMPTY_WEEK));
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [errors, setErrors] = useState<string[] | null>(null);

  const setDay = (day: Weekday, ranges: { open: string; close: string }[]) => {
    setDraft((prev) => ({ ...prev, [day]: ranges }));
    setErrors(null);
  };

  const save = async () => {
    setSaving(true);
    setErrors(null);
    try {
      const res = await restaurantsApi.putOperatingHours(restaurantId, draft);
      onSaved(res.operatingHours, res.timezone);
    } catch (e) {
      const fromServer = operatingHoursErrorsFrom(e);
      // The gateway lists EVERY fault at once (`parseOperatingHours` collects
      // rather than stops at the first) — showing one would send a person
      // back around the loop per mistake, so all of them render, in the
      // validator's own words.
      setErrors(fromServer ?? [(e as Error)?.message || 'Operating hours could not be saved']);
      throw e;
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    setClearing(true);
    setErrors(null);
    try {
      const res = await restaurantsApi.putOperatingHours(restaurantId, null);
      onSaved(res.operatingHours, res.timezone);
    } catch (e) {
      setErrors([(e as Error)?.message || 'Could not record the hours as unknown']);
      throw e;
    } finally {
      setClearing(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      label="Opening hours"
      title="When is it open?"
      footer={
        <span>
          Times are local to this house's own clock. A range that crosses midnight must be
          the last of its day.
        </span>
      }
    >
      <div className="st-hours">
        {errors && (
          <div role="alert" className="st-failed">
            <p>These hours were not saved — the validator said:</p>
            <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}

        {WEEKDAYS.map((day) => {
          const ranges = draft[day] ?? [];
          const closed = ranges.length === 0;
          const change = (i: number, edge: 'open' | 'close', value: string) =>
            setDay(day, ranges.map((r, j) => (j === i ? { ...r, [edge]: value } : r)));
          return (
            <div key={day} className="st-day">
              <div className="st-day__head">
                <span>{WEEKDAY_LABELS[day]}</span>
                <label>
                  <input type="checkbox" checked={closed} onChange={() => setDay(day, closed ? [{ ...DEFAULT_RANGE }] : [])} />
                  Closed
                </label>
              </div>
              {ranges.map((r, i) => (
                <div key={i} className="st-day__range">
                  <input type="time" className="st-ink" style={fieldStyle} value={r.open}
                    aria-label={`${WEEKDAY_LABELS[day]} range ${i + 1} opens`}
                    onChange={(e) => change(i, 'open', e.target.value)} />
                  <span>to</span>
                  <input type="time" className="st-ink" style={fieldStyle} value={r.close}
                    aria-label={`${WEEKDAY_LABELS[day]} range ${i + 1} closes`}
                    onChange={(e) => change(i, 'close', e.target.value)} />
                  <button type="button" className="st-day__drop" aria-label={`Remove ${WEEKDAY_LABELS[day]} range ${i + 1}`}
                    onClick={() => setDay(day, ranges.filter((_, j) => j !== i))}>
                    <X size={18} aria-hidden />
                  </button>
                </div>
              ))}
              {!closed && (
                <button type="button" className="st-day__add" disabled={ranges.length >= MAX_RANGES_PER_DAY}
                  onClick={() => setDay(day, [...ranges, { ...DEFAULT_RANGE }])}>
                  <Plus size={16} aria-hidden /> Add another opening
                </button>
              )}
            </div>
          );
        })}

        <div className="st-hours__acts">
          <Action run={save} disabled={clearing}>Save hours</Action>
          <Action tone="quiet" busy="Recording…" done="Recorded" run={clear} disabled={saving}>Record the hours as unknown instead</Action>
        </div>
      </div>
    </Sheet>
  );
}

export function HoursSection({ data }: { data: SettingsNextData }) {
  const { hours, canManage, restaurantId, houseTimeZone } = data;
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (hours.status !== 'ok') setEditing(false);
  }, [hours.status]);

  return (
    <>
    <Register remote={hours} name="this house's operating hours" rows={4}>
      {(reg) => {
        const known = reg.operatingHours !== null;
        return (
          <>
            {reg.storedHoursErrors && (
              <Note role="alert">
                The saved hours for this house do not parse and are being read as unknown:{' '}
                {reg.storedHoursErrors.join('; ')}.
              </Note>
            )}
            <Row
              label="When is it open?"
              cert={hoursOpenCert(reg)}
              consequence="Not stated is different from closed: nothing assumes a schedule, and every reader answers “unknown”."
              provenance={{
                kept: 'restaurant',
                when: reg.updatedAt,
                whenUnknown: PROVENANCE_UNKNOWN.neverWritten,
                // common/operating-hours/operating-hours.ts (isOpenAt, serviceWindows)
                readBy: 'everything that asks whether the house is open, and which day of service it is',
              }}
              say={
                known
                  ? <Week hours={reg.operatingHours as OperatingHours} />
                  : `${EM} not stated. Nobody has recorded when this house opens.`
              }
              control={canManage ? <Action onClick={() => setEditing(true)}>{known ? 'Edit' : 'Set hours'}</Action> : undefined}
            />
            <Row
              label="Which clock does it keep?"
              cert={hoursTimezoneCert(reg, houseTimeZone)}
              provenance={{
                kept: 'restaurant', when: null, whenUnknown: 'restaurants.timezone carries no changed-at of its own',
                // common/operating-hours/operating-hours.ts (assertZone)
                readBy: 'the same reading of your hours: every hour above is read on this clock',
              }}
              say={
                reg.timezone
                  ? `${reg.timezone}. Every hour on this page is read in it.`
                  : 'Not recorded. Without a zone the hours above cannot be placed on a clock, and every reader of them answers “timezone unknown”.'
              }
              control={
                <Link to="/settings?tab=time-zone" className="hl-btn">
                  Change in Time zone
                </Link>
              }
            />
          </>
        );
      }}
    </Register>
    {editing && hours.data && restaurantId && (
      <DaySheet
        restaurantId={restaurantId}
        initial={hours.data.operatingHours}
        onClose={() => setEditing(false)}
        onSaved={(next, timezone) => {
          hours.set({ ...(hours.data as NonNullable<typeof hours.data>), operatingHours: next, timezone, updatedAt: new Date().toISOString() });
          setEditing(false);
        }}
      />
    )}
    </>
  );
}

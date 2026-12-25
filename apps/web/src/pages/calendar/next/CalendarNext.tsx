/**
 * CalendarNext — the Mudavym redesign of `/calendar` (ADR 0044 p4 wave).
 * Live in code for every house since ADR 0149 row 36 (2026-09-17) —
 * `mudavym_design_calendar` is no longer read.
 *
 * The founder's verdict, quoted from 06-pages/MAKEOVER-VERDICTS.md:
 *
 *   `/calendar` — **KEEP.** *"I really prefer the new version. That's for
 *   sure."* The one page named in the founder's opening as unreservedly liked.
 *
 * A KEEP is the hardest brief: nothing to fix, so the only way to spend the
 * work is to make the page mean what the house means. The structural idea that
 * does it: **the day is the unit of record, and deliveries are the spine.**
 * Month, Week, Day and Agenda are four magnifications of one book, every view
 * sorts deliveries to the top and gives them the seal rule, and a delivery that
 * arrived is *ruled off* with the house double rule — a day whose whole
 * delivery account is settled is ruled off as a day, under a dry-pressed seal.
 * (The dashboard's SalesCalendar set that grid voice; this page keeps the
 * voice and does not import a line of it.)
 *
 * Kept from the shipping page, all of it: Month / Week / Day / Agenda, drag to
 * move or resize, click an empty slot to create, full event editing, custom
 * event types, vendor links, and the command-palette deep link
 * `/calendar?openModal=true[&date=…]` — which this page also fixes: the legacy
 * hands `date=today` straight to `new Date()`, producing an Invalid Date
 * (CalendarPage.tsx:236, reached from quickActions.ts:81).
 *
 * Deliberately NOT built: the meeting-memo prompt. It asks for notes and
 * discards them (calendar.md §10) and there is no documents upload path to
 * persist them to; collecting into a void is the exact fault ADR 0020 names.
 *
 * Both grounds ship: warm paper by default, Warm Charcoal under the app's dark
 * theme or an explicit `ground="charcoal"`.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import { Collapse } from '@/components/mudavym/Collapse';
import { PressAct } from '@/pages/receiving/next/PressAct';
import { useKeptNotice } from '@/pages/receiving/next/useKeptNotice';
import { useIsPhone } from '@/hooks/useIsPhone';
import { animate, settle } from '@/lib/mudavym';
import {
  EM,
  addDays,
  addMonths,
  countPhrase,
  dayKey,
  longDay,
  parseDayKey,
  periodLabel,
  relDay,
  sinceOrUntil,
  startOfWeek,
  type CalView,
} from './cal-format';
import { isDelivery, useCalendarNextData, type CalEvent } from './useCalendarNextData';
import MonthLedger, { DayLedger, type MovePatch } from './MonthLedger';
import TimeGrid from './TimeGrid';
import AgendaRoll from './AgendaRoll';
import ThisWeek from './ThisWeek';
import { weekAhead } from './week-ahead';
import EventSheet, { type SheetTarget } from './EventSheet';
import MeetingNotePanel, { meetingsAwaitingNote, withoutNotedMeetings } from './MeetingNotePanel';
import { useDayNotesInRange } from '@/hooks/queries';
import { getErrorMessage } from '@/services/api/client';
import CalendarLinkSheet from './CalendarLinkSheet';
import { useMyCalendarLink } from '@/components/calendar-link/useMyCalendarLink';
import { SlidingPill } from '../../../components/mudavym/SlidingPill';
import './calendar-next.css';

const VIEWS: Array<{ key: CalView; label: string; hint: string }> = [
  { key: 'month', label: 'Month', hint: 'm' },
  { key: 'week', label: 'Week', hint: 'w' },
  { key: 'day', label: 'Day', hint: 'd' },
  { key: 'agenda', label: 'Agenda', hint: 'a' },
];

/**
 * `?new=<url-safe JSON>` — a drafted entry handed over by another page
 * (`/recommendations`'s "Put it on the day-book", minted by
 * `pages/recommendations/next/rec-daybook.ts`).
 *
 * Untrusted by construction: it is a URL, so a person can edit it or be sent
 * one. Everything is bounded here — the parse cannot throw, `date` must be a
 * plain `YYYY-MM-DD`, the strings are trimmed and length-capped — and the
 * sheet treats what comes back as defaults a person still edits, so a bad
 * link produces a wrong-looking form, never a wrong row. A link that cannot be
 * read at all still OPENS the sheet, empty, carrying the reason in words:
 * going quiet after a person clicked something reports the absence of a draft
 * as health.
 */
function readNewParam(
  raw: string | null,
): { date: string | null; prefill: NonNullable<Extract<SheetTarget, { mode: 'create' }>['prefill']> } | null {
  if (!raw) return null;
  // A link that cannot be read still opens the sheet, empty, carrying the
  // reason in words. Returning null here would report "no draft arrived" as
  // "nothing happened", which is the one fault this house does not ship.
  const unreadable = {
    date: null,
    prefill: { unreadable: 'The link that opened this carried a drafted entry this page could not read.' },
  };
  let d: unknown;
  try {
    d = JSON.parse(decodeURIComponent(raw));
  } catch {
    return unreadable; // it never throws on arrival
  }
  if (!d || typeof d !== 'object') return unreadable;
  const o = d as Record<string, unknown>;
  const str = (v: unknown, cap: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, cap) : undefined;
  const date = typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : null;
  return {
    date,
    prefill: { title: str(o.title, 200), type: str(o.type, 64), note: str(o.note, 2000) },
  };
}

/** A day named in a link: a real `YYYY-MM-DD`, or `today`; anything else is null. */
function readDay(raw: string | null): string | null {
  if (raw === 'today') return dayKey(new Date());
  if (!raw || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return null;
  const day = raw.slice(0, 10);
  return dayKey(parseDayKey(day)) === day ? day : null;
}

type Moved = { n: number; title: string; state: 'moving' | 'moved' | 'refused'; said: string };

/** `expand-series` mints a drawn occurrence's id this way; the row is the part before it. */
const OCCURRENCE = /__occ_.*$/;

export interface CalendarNextProps {
  /** Force the Warm Charcoal ground regardless of app theme (ADR 0042). */
  ground?: 'charcoal';
}

export default function CalendarNext({ ground }: CalendarNextProps) {
  const [view, setView] = useState<CalView>('month');
  const [cursor, setCursor] = useState(() => new Date());
  const [selected, setSelected] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetTarget | null>(null);
  /**
   * THE NOTE PROMPT (ADR 0111; built 2026-09-06, packet 2).
   *
   * Which meeting's note is open, and which have been answered. `answered` is
   * held IN THIS SESSION and not persisted, because the day-book has no column
   * that records "we asked about this one": inventing a localStorage flag would
   * make one browser's silence look like the house's answer. So the question
   * comes back on a reload until the note is written or there is nothing to
   * note — which is the truthful behaviour, and is said in the page note.
   */
  const [notingId, setNotingId] = useState<string | null>(null);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  /* ── connect my calendar (ADR 0111, 2026-09-21) — a READ on open, never a
     mint; the link is made only by the button inside the sheet. */
  const calLink = useMyCalendarLink();
  const [linkOpen, setLinkOpen] = useState(false);
  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const isPhone = useIsPhone();
  const [finding, setFinding] = useState(false);
  const [whole, setWhole] = useState(false);
  /** The last entry moved by hand, with that move's own outcome. */
  const [moved, setMoved] = useState<Moved | null>(null);
  const moveNo = useRef(0);
  /** `?event=<id>`: held until the period on screen has been read, then asked for by id. */
  const [wanted, setWanted] = useState<string | null>(null);
  const wantNo = useRef(0);
  /** What became of an entry asked for by link, when it did not simply open. */
  const [linked, setLinked] = useState<{ said: string; bad: boolean } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const data = useCalendarNextData(view, cursor, { q, type: typeFilter });
  const unread = useKeptNotice(
    !data.isError
      ? null
      : data.hasEvents
        ? `The book could not be refreshed (${data.errorMessage}) — what is drawn below is the last answer, not the present.`
        : `The calendar register could not be read (${data.errorMessage}). Nothing below is claimed: the days keep their places and their entries are unknown.`,
    data.refetch,
  );

  /**
   * What the page is allowed to say about reminders, in one line.
   *
   * It used to say "Reminders set here live in this browser only — there is no
   * server-side reminder job", which was true and is not any more (ADR 0109).
   * The replacement is not a fixed sentence either: the cron serves only
   * opted-in tenants and only while the process is alive, so the line is drawn
   * from `GET /calendar/reminders/status` and says "unknown" when the job
   * cannot be read rather than asserting that reminders are being sent.
   */
  const reminderLine = (() => {
    const job = data.reminderJob;
    if (job.isLoading) return `Reading the reminder job${EM}`;
    if (job.isError || !job.status) return 'The reminder job could not be read.';
    if (!job.status.armed) return 'The reminder job is built but not switched on.';
    if (job.status.served === false) return 'No reminders are sent for this restaurant.';
    if (job.status.served === null) return 'Whether reminders are sent here is unknown.';
    if (!job.status.ledgerReadable) return 'Reminders are sent by the server; its ledger is unreadable.';
    if (!job.status.lastRun) return 'Reminders are sent by the server; it has not run here yet.';
    return `Reminders are sent by the server — last run ${sinceOrUntil(job.status.lastRun.startedAt)}.`;
  })();

  /** Sending here and proven so; anything less is said on the page, not folded. */
  const reminderIsWell =
    data.reminderJob.isLoading ||
    (!data.reminderJob.isError &&
      data.reminderJob.status?.armed === true &&
      data.reminderJob.status.served === true &&
      data.reminderJob.status.ledgerReadable);

  /**
   * What the page may say about the sky, in one line.
   *
   * The overlay is a transcription of somebody else's published forecast, so
   * the line always names them. When there is nothing to draw it says why —
   * the one thing it may never do is go quiet, because a blank weather column
   * reads as fair weather (DESIGN-FOUNDATION §6's standing objection, answered
   * in ADR 0111 §2 by attribution rather than by omission).
   */
  const skyLine = (() => {
    const w = data.weather;
    if (w.isLoading) return `Reading the forecast${EM}`;
    if (w.isError) return `The forecast register could not be read (${w.errorMessage}).`;
    const win = w.window;
    if (!win) return null;
    if (win.refusal) return win.refusal;
    if (win.staleReason) {
      return `${win.staleReason} What is drawn is the last forecast read${
        win.ageMinutes !== null ? `, ${win.ageMinutes} minutes ago` : ''
      } — not the present.`;
    }
    if (win.readings.length === 0) {
      return `${win.issuer} published no readings for these dates.`;
    }
    return `Sky by ${win.issuer}${
      win.horizonDays !== null ? `, ${win.horizonDays} days ahead` : ''
    }; each day names its own issue time.`;
  })();

  /** True when `skyLine` is reporting a failure rather than describing one. */
  const skyIsDark =
    data.weather.isError ||
    !!data.weather.window?.refusal ||
    !!data.weather.window?.staleReason;

  /**
   * What the page may say about the passed days. Separate from `skyLine`
   * because the two registers fail separately — "no POS is connected" and "no
   * location is set" are different sentences.
   */
  const recordLine = (() => {
    const r = data.record;
    if (r.isError) return `The day record could not be read (${r.errorMessage}).`;
    const win = r.window;
    if (!win) return null;
    if (win.recordedRefusal) return win.recordedRefusal;
    if (!win.posConnected) {
      return 'No sales register is connected, so a passed day holds no record of its trading.';
    }
    return null;
  })();

  /* "Show the working" — the page turns when the magnification changes. */
  useEffect(() => {
    if (stageRef.current) {
      animate(
        stageRef.current,
        [
          { opacity: 0, transform: 'translateY(8px)' },
          { opacity: 1, transform: 'none' },
        ],
        settle,
      );
    }
  }, [view]);

  /* ── the command-palette deep link ────────────────────────────────────── */
  const [params, setParams] = useSearchParams();
  // `?connect=1` opens "Connect my calendar" — where the dashboard and the
  // settings pages send a person. It opens the sheet; it makes nothing.
  useEffect(() => {
    if (params.get('connect') !== '1') return;
    setLinkOpen(true);
    setParams(
      (prev) => {
        prev.delete('connect');
        return prev;
      },
      { replace: true },
    );
  }, [params, setParams]);
  useEffect(() => {
    const take = (...keys: string[]) =>
      setParams(
        (prev) => {
          keys.forEach((k) => prev.delete(k));
          return prev;
        },
        { replace: true },
      );
    const goTo = (day: string) => {
      dropLinked();
      setCursor(parseDayKey(day));
      setSelected(day);
    };
    // `?new=` first: a link carrying both is the richer one, and the drafted
    // entry is what the person clicked.
    const drafted = readNewParam(params.get('new'));
    if (drafted) {
      const day = drafted.date ?? dayKey(new Date());
      goTo(day);
      setSheet({ mode: 'create', date: day, startTime: null, prefill: drafted.prefill });
      take('new');
      return;
    }
    if (params.get('openModal') === 'true') {
      // A day it cannot read opens the sheet on today: the entry is what was asked for.
      const day = readDay(params.get('date')) ?? dayKey(new Date());
      goTo(day);
      setSheet({ mode: 'create', date: day, startTime: null });
      take('openModal', 'date');
      return;
    }
    // A plain `?date=` is "show me that day": the assistant opens the calendar
    // this way, often while the page is already up. No sheet, nothing to write.
    if (params.get('date') !== null) {
      const day = readDay(params.get('date'));
      if (day) {
        setView((v) => (v === 'day' ? v : 'month'));
        goTo(day);
      }
      take('date');
      return;
    }
    const id = params.get('event');
    if (id) {
      wantNo.current += 1;
      setWanted(id);
      setLinked(null);
      take('event');
    }
  }, [params, setParams]);

  useEffect(() => {
    if (!wanted || !data.hasEvents) return;
    const open = (event: CalEvent) => {
      setCursor(parseDayKey(event.date));
      setSelected(event.date);
      setSheet({ mode: 'edit', event });
    };
    const event = data.events.find((e) => e.id === wanted || e.seriesId === wanted);
    setWanted(null);
    if (event) {
      open(event);
      return;
    }
    // Moving the page or opening something else meanwhile drops the answer.
    const n = wantNo.current;
    setLinked({ said: 'Finding the entry you opened…', bad: false });
    data.readEvent(wanted.replace(OCCURRENCE, '')).then(
      (found) => {
        if (wantNo.current !== n) return;
        if (!found) {
          setLinked({ said: 'The entry you opened is not in this calendar. It may have been removed.', bad: true });
          return;
        }
        setLinked(null);
        open(found);
      },
      (err) => {
        if (wantNo.current !== n) return;
        setLinked({ said: `The entry you opened could not be read (${getErrorMessage(err)}).`, bad: true });
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, data.hasEvents, data.events]);

  const dropLinked = () => {
    wantNo.current += 1;
    // Still waiting for the period to be read: it has not been asked for yet.
    setWanted(null);
    setLinked(null);
  };
  const showView = (next: CalView) => {
    dropLinked();
    setView(next);
  };
  const pickDay = (day: string | null) => {
    dropLinked();
    setSelected(day);
  };

  /* ── keyboard: parity with the shipping page (NEW-399) ────────────────── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || sheet) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable))
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case 't':
          goToday();
          break;
        case 'm':
          showView('month');
          break;
        case 'w':
          showView('week');
          break;
        case 'd':
          showView('day');
          break;
        case 'a':
          showView('agenda');
          break;
        case 'n':
          e.preventDefault();
          createOn(selected ?? dayKey(cursor));
          break;
        case 'ArrowLeft':
          step(-1);
          break;
        case 'ArrowRight':
          step(1);
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, view, cursor, selected, isPhone, whole]);

  const strip = isPhone && view === 'month' && !whole;

  function goToday() {
    setSelected(null);
    dropLinked();
    setMoved(null);
    setCursor(new Date());
  }

  function step(delta: number) {
    setSelected(null);
    dropLinked();
    setMoved(null);
    setCursor((c) => {
      if (strip) return addDays(startOfWeek(c), delta * 7);
      if (view === 'month') return addMonths(c, delta);
      if (view === 'week') return addDays(startOfWeek(c), delta * 7);
      return addDays(c, delta);
    });
  }

  const openEvent = (event: CalEvent) => {
    dropLinked();
    setSheet({ mode: 'edit', event });
  };
  const closeSheet = () => {
    // An answered failure belongs to the entry it was about, not to the next one opened.
    for (const m of [data.create, data.update, data.remove, data.createType, data.deleteType]) if (m.isError) m.reset();
    setSheet(null);
  };
  const createOn = (day: string, startTime: string | null = null) => {
    dropLinked();
    setSheet({ mode: 'create', date: day, startTime });
  };

  const move = (event: CalEvent, patch: MovePatch) => {
    const n = ++moveNo.current;
    const title = event.title;
    setMoved({
      n,
      title,
      state: 'moving',
      said: patch.eventDate
        ? `is now on ${longDay(patch.eventDate)}${patch.eventTime ? `, ${patch.eventTime}` : ''}`
        : `now ends at ${patch.eventTimeEnd}`,
    });
    data.move.mutateAsync({ id: event.seriesId, patch }).then(
      () => setMoved((m) => (m?.n === n ? { ...m, state: 'moved' } : m)),
      // A refusal always takes the line, even after a later move or a turn of the page.
      (err) => setMoved({ n, title, state: 'refused', said: getErrorMessage(err) }),
    );
  };

  /* Meetings that have ended and carry no note yet, minus the ones answered in
     this session. Since 2026-09-21 a note lives in its own table
     (calendar_day_notes), not in the entry's description, so the events alone
     cannot say which meetings already carry one: the notes across the same
     days are read, and a meeting they answer is not listed. Until that read
     answers, nothing is listed; if it FAILS, the meetings are listed with a
     line saying their notes could not be read — never as if there were none. */
  const noteCandidates = useMemo(
    () => meetingsAwaitingNote(data.events, new Date()).filter((e) => !answered.has(e.id)),
    [data.events, answered],
  );
  // `meetingsAwaitingNote` sorts oldest first, so the ends are the range.
  const noteRange = useMemo(
    () =>
      noteCandidates.length === 0
        ? null
        : { from: noteCandidates[0].date, to: noteCandidates[noteCandidates.length - 1].date },
    [noteCandidates],
  );
  const notesRead = useDayNotesInRange(noteRange);
  const notesUnread = noteRange !== null && notesRead.isError;
  const awaitingNote = useMemo(() => {
    if (notesRead.data) return withoutNotedMeetings(noteCandidates, notesRead.data);
    return notesUnread ? noteCandidates : [];
  }, [noteCandidates, notesRead.data, notesUnread]);

  /* ── the standing line: only what the page actually knows ─────────────── */
  const standing = useMemo(() => {
    if (!data.hasEvents) {
      if (data.isLoading) return 'Reading the book…';
      return `${EM} The book has not been read.`;
    }
    const deliveries = data.shown.filter(isDelivery);
    const ruled = deliveries.filter(data.isRuledOff).length;
    if (data.shown.length === 0) return 'Nothing planned in this period yet.';
    const parts = [
      countPhrase(deliveries.length, 'delivery', 'deliveries'),
      countPhrase(data.shown.length - deliveries.length, 'other entry', 'other entries'),
    ].filter(Boolean);
    const tail = ruled > 0 ? ` ${ruled} ruled off.` : '';
    return `${parts.join(' and ')}.${tail}`;
  }, [data.hasEvents, data.isLoading, data.shown, data.isRuledOff]);

  const typesPresent = useMemo(
    () => Array.from(new Set(data.events.map((e) => e.type))).sort(),
    [data.events],
  );

  const now = new Date();
  const ahead = data.hasEvents ? weekAhead(data, now) : null;
  const todayInView = dayKey(now) >= data.start && dayKey(now) <= data.end;

  /* The answer in one line, and only where today is on the page and unfiltered. */
  const status = (() => {
    if (!ahead || data.hiddenByFilter > 0 || data.shown.length === 0) return standing;
    const due =
      ahead.dueToday > 0
        ? `${countPhrase(ahead.dueToday, 'delivery', 'deliveries')} still due today`
        : ahead.arrivedToday > 0
          ? 'Everything due today has arrived'
          : 'No deliveries due today';
    return ahead.notArrived.length > 0 ? `${due}, ${ahead.notArrived.length} from earlier not marked arrived` : due;
  })();

  /** Nothing in the book: the panel's own button is the one next thing to do. */
  const starting =
    view === 'month' && !selected && todayInView && data.hasEvents && data.events.length === 0 && !data.noRestaurant && !data.forbidden;

  const newEvent = () => createOn(selected ?? dayKey(strip || view !== 'month' ? cursor : todayInView ? now : cursor));

  const search = (
    <>
      <input
        className="cn-input cn-search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search this period"
        aria-label="Search the entries in this period"
      />
      {typesPresent.length > 0 && (
        <select
          className="cn-input cn-type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter by type"
        >
          <option value="">Every type</option>
          {typesPresent.map((t) => (
            <option key={t} value={t}>
              {t.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      )}
    </>
  );
  const connect = (
    <button
      type="button"
      className="cn-btn cn-ink"
      data-tour={isPhone ? undefined : 'calendar-connect'}
      onClick={() => setLinkOpen(true)}
    >
      {calLink.link?.connected ? 'My calendar link' : 'Connect my calendar'}
    </button>
  );

  const side =
    view === 'day' ? (
      <DayLedger
        key={dayKey(cursor)}
        day={dayKey(cursor)}
        data={data}
        onOpenEvent={openEvent}
        onCreateAt={createOn}
      />
    ) : view !== 'month' ? null : selected ? (
      <DayLedger
        key={selected}
        day={selected}
        data={data}
        onOpenEvent={openEvent}
        onCreateAt={createOn}
        onClose={() => setSelected(null)}
      />
    ) : todayInView ? (
      <ThisWeek
        data={data}
        ahead={ahead ?? { notArrived: [], days: [], dueToday: 0, arrivedToday: 0 }}
        now={now}
        most={isPhone ? 4 : 5}
        onOpenEvent={openEvent}
        onCreate={() => createOn(dayKey(now))}
      />
    ) : (
      <section className="cn-panel" aria-label="The day">
        <h2 className="cn-h2">No day picked</h2>
        <p className="cn-quiet">Pick a day to see what is on it.</p>
      </section>
    );

  return (
    <div className="mudavym cn-page" data-ground={ground}>
      <div className="cn-shell">
        <PageHead
          title={periodLabel(view, cursor)}
          status={status}
          more={isPhone ? undefined : connect}
          action={
            <button
              type="button"
              data-tour="calendar-new"
              className={starting ? 'cn-btn cn-ink' : 'mdv-btn mdv-btn--seal'}
              onClick={newEvent}
            >
              New event
            </button>
          }
        />

        <div className="cn-tools">
          <SlidingPill<CalView>
            className="cn-views"
            ariaLabel="Magnification"
            value={view}
            onChange={(key) => {
              // A day picked on the month is the day you meant; carry it
              // into the finer magnifications rather than dropping the
              // operator back on the first of the month.
              if (selected && (key === 'day' || key === 'week')) {
                setCursor(parseDayKey(selected));
              }
              if (key !== 'month') setSelected(null);
              showView(key);
            }}
            options={VIEWS.map((v) => ({ value: v.key, label: v.label, title: `${v.label} (${v.hint})` }))}
          />
          <div className="cn-nav">
            <button type="button" className="cn-btn cn-icon cn-ink" onClick={() => step(-1)} aria-label="Previous period">
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button type="button" className="cn-btn cn-ink" onClick={goToday}>
              Today
            </button>
            <button type="button" className="cn-btn cn-icon cn-ink" onClick={() => step(1)} aria-label="Next period">
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          {isPhone && (
            <div className="cn-nav">
              {view === 'month' && (
                <button type="button" className="cn-btn cn-ink" aria-expanded={whole} onClick={() => setWhole((v) => !v)}>
                  {whole ? 'One week' : 'Whole month'}
                </button>
              )}
              <button
                type="button"
                className="cn-btn cn-icon cn-ink cn-find"
                aria-label="Search, filter and calendar link"
                data-tour="calendar-find"
                aria-expanded={finding}
                data-on={q !== '' || typeFilter !== '' || undefined}
                onClick={() => setFinding((v) => !v)}
              >
                <Search size={18} aria-hidden="true" />
              </button>
            </div>
          )}
          {!isPhone && (
            <div className="cn-filter" data-tour="calendar-find">
              {search}
            </div>
          )}
        </div>
        {isPhone && (
          <Collapse open={finding}>
            <div className="cn-filter">
              {search}
              {connect}
            </div>
          </Collapse>
        )}

        {calLink.link?.houseLinkRetired && !calLink.link.connected && (
          <p role="status" className="cn-notice">
            <span>
              The shared calendar link for this house was switched off. Everyone now connects their
              own calendar, showing what they may see.
            </span>
            <button type="button" className="cn-btn cn-ink" onClick={() => setLinkOpen(true)}>
              Connect my calendar
            </button>
          </p>
        )}

        {data.noRestaurant && (
          <p role="status" className="cn-notice">
            No restaurant is active, so there is no book to open. Pick a restaurant and the calendar
            will read.
          </p>
        )}

        {data.forbidden && (
          <p role="status" className="cn-notice">
            The gateway answered <strong>403</strong> for this restaurant&apos;s calendar. Your
            account cannot read it — this is a permission answer, not an empty schedule.
          </p>
        )}

        {unread.notice && !data.forbidden && (
          <div role="alert" className="cn-notice">
            <span>{unread.notice}</span>
            <PressAct className="cn-btn cn-ink" doneLabel="Read" onAct={unread.again}>
              Try again
            </PressAct>
          </div>
        )}

        {data.isLoading && !data.hasEvents && (
          <p role="status" className="sr-only">
            Reading the entries for {data.start} → {data.end}…
          </p>
        )}

        {linked && (
          <p role={linked.bad ? 'alert' : 'status'} className={linked.bad ? 'cn-notice' : 'cn-quiet'}>
            {linked.said}
          </p>
        )}

        {data.hiddenByFilter > 0 && (
          <p className="cn-quiet">
            {data.hiddenByFilter} {data.hiddenByFilter === 1 ? 'entry is' : 'entries are'} held back
            by the filter.
          </p>
        )}

        {data.truncated && (
          <p role="status" className="cn-notice">
            {data.windowTotal !== null
              ? `This period holds ${data.windowTotal.toLocaleString()} entries and only the first ${data.windowRead.toLocaleString()} are drawn`
              : `Only the first ${data.windowRead.toLocaleString()} entries of this period are drawn`}
            , so the counts on this page are short. Switch to a week or a day to see every entry.
          </p>
        )}

        {data.unexpandedSeries.length > 0 && (
          <p role="status" className="cn-notice">
            {data.unexpandedSeries.length === 1 ? 'One repeating entry' : `${data.unexpandedSeries.length} repeating entries`}{' '}
            could not be drawn on every date it falls on —{' '}
            {data.unexpandedSeries.map((s) => `“${s.title || s.id}”: ${s.reason}`).join('; ')}. Only its
            stored first date is drawn, and only when that date is in view.
          </p>
        )}

        {data.weather.window?.advisories.map((a) => (
          <p key={a.headline} role="status" className="cn-notice">
            <span>
              <strong>{a.event}</strong> — {a.headline}
            </span>
          </p>
        ))}

        <div ref={stageRef} className="cn-stage" data-view={view} data-side={side ? true : undefined}>
          <div className="cn-main">
            {view === 'month' && (
              <MonthLedger
                data={data}
                cursor={cursor}
                selected={selected}
                onSelect={pickDay}
                onOpenEvent={openEvent}
                compact={isPhone}
                whole={whole}
                onMove={move}
              />
            )}
            {(view === 'day' || (view === 'week' && !isPhone)) && (
              <TimeGrid
                data={data}
                cursor={cursor}
                days={view === 'week' ? 7 : 1}
                onOpenEvent={openEvent}
                onMove={move}
                onCreateAt={(day, hour) => createOn(day, `${String(hour).padStart(2, '0')}:00`)}
              />
            )}
            {view === 'week' && isPhone && <AgendaRoll data={data} onOpenEvent={openEvent} week />}
            {view === 'agenda' && <AgendaRoll data={data} onOpenEvent={openEvent} />}
            {moved && (
              <p
                role={moved.state === 'refused' ? 'alert' : 'status'}
                className="cn-moved"
                data-bad={moved.state === 'refused' || undefined}
              >
                {moved.state === 'refused'
                  ? `${moved.title} was not moved: ${moved.said}`
                  : moved.state === 'moving'
                    ? `Moving ${moved.title}…`
                    : `${moved.title} ${moved.said}.`}
              </p>
            )}
          </div>
          {side}
        </div>

        {/* THE QUESTION, ASKED AFTER THE MEETING ENDS (ADR 0111 · census 102).
            One line per meeting that has finished and carries no note. It never
            claims the meeting happened — the entry says when it was, and the
            house asks. */}
        {awaitingNote.length > 0 && (
          <section
            aria-label={notesUnread ? 'Meetings whose notes could not be read' : 'Meetings without a note'}
            className="cn-notes"
          >
            <h2 className="cn-h2">Meetings to write up</h2>
            {notesUnread && (
              <p className="cn-quiet" data-testid="cn-note-unread">
                Whether these already have a note could not be read ({getErrorMessage(notesRead.error)}).
              </p>
            )}
            {awaitingNote.map((e) => (
              <p
                key={e.id}
                className="cn-noterow"
                data-testid="cn-note-prompt"
              >
                <span>
                  {e.title} ended {relDay(e.date)}. A note from it?
                </span>
                <button
                  type="button"
                  className="cn-btn cn-ink"
                  data-testid="cn-note-open"
                  onClick={() => setNotingId(e.id)}
                >
                  Write one
                </button>
              </p>
            ))}
          </section>
        )}

        <div className="cn-foot">
          {/* What could not be read stays in sight: a blank sky must not pass for a fair one. */}
          {skyLine && skyIsDark && (
            <p role="status" className="cn-quiet">
              {skyLine}
            </p>
          )}
          {data.weather.window &&
            !data.weather.window.refusal &&
            !data.weather.window.advisoriesReadable && (
              <p className="cn-quiet">
                The advisory feed could not be read, so this page is not saying
                whether a warning is in force — only that it does not know.
              </p>
            )}
          {recordLine && <p className="cn-quiet">{recordLine}</p>}
          {data.hasEvents && !data.ordersKnown && data.events.some((e) => e.orderId) && (
            <p className="cn-quiet">
              The orders book has not answered, so a delivery can only be ruled off by its own status
              — not by its linked order arriving.
            </p>
          )}
          {!reminderIsWell && <p className="cn-quiet">{reminderLine}</p>}
          <Why label="About this calendar">
            {status !== standing && <p>On this page: {standing}</p>}
            <p>A double rule means the account is ruled off: the delivery arrived.</p>
            <p>A filled mark is a delivery still to come; a ring is one that arrived; a grey mark is anything else.</p>
            {skyLine && !skyIsDark && <p>{skyLine}</p>}
            {reminderIsWell && <p>{reminderLine}</p>}
          </Why>
        </div>
      </div>

      {sheet && <EventSheet data={data} target={sheet} onClose={closeSheet} />}

      {/* The question, asked after the meeting ends. `MEETING_KINDS` is what the
          house means by a meeting; an entry that already carries notes is not
          asked about again, because it has been answered in the book itself. */}
      <MeetingNotePanel
        open={notingId !== null}
        event={data.events.find((e) => e.id === notingId) ?? null}
        data={data}
        onClose={() => {
          if (notingId) setAnswered((prev) => new Set(prev).add(notingId));
          setNotingId(null);
        }}
        onSaved={() => void data.refetch().catch(() => undefined)}
      />
      {linkOpen && <CalendarLinkSheet state={calLink} onClose={() => setLinkOpen(false)} />}
    </div>
  );
}

/**
 * `/notifications`: what is new that I must act on (ADR 0044, ADR 0443).
 *
 * One list at a time. "Needs you" opens first: urgent lines, then the oldest,
 * then what the house drafted and did not send. Working a line moves it to
 * "Done"; it is never removed. "Put off" holds what this browser is sleeping,
 * and "Prices" the three price registers an owner or manager may read. Search,
 * filters and the day are one button away; how the page reads is folded at the
 * foot.
 *
 * Producers once wrote emoji into stored titles, so every title and message
 * goes through `plainText()` and the page draws the register's own mark.
 *
 * HONESTY (ADR 0020): every register carries loading / unreadable / ready, a
 * refusal is told apart from a breakage, and the book says how much of itself
 * it is showing.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { RotateCw, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { Answer } from '@/components/house/Answer';
import { useSettled } from '@/components/house/useSettled';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill, type SlidingPillOption } from '@/components/mudavym/SlidingPill';
import { Arriving, SkeletonRows } from '@/components/mudavym';
import { Why } from '@/components/mudavym/Why';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { useAuth } from '@/contexts/AuthContext';
import type { Notification } from '@/services/api/notifications';
import BookRow from './BookRow';
import BookFilterBar from './BookFilterBar';
import { NoteDays } from './NoteDays';
import MarketPricePanel from './MarketPricePanel';
import MarketIndexPanel from './MarketIndexPanel';
import { HouseBand } from './HouseBand';
import { HeldBand } from './HeldBand';
import { useHeldLowStock } from './useHeldLowStock';
import { TYPE_CHOICES, matchesQuery } from './nt-book';
import { DURATIONS } from './nt-snooze';
import { EM, KIND_ORDER, SANS, iconForKind, isHouseActed, kindOf, plainText } from './nt-format';
import './notifications-next.css';
import { POLL_MS, useNotificationsNextData } from './useNotificationsNextData';

type Tab = 'needs' | 'done' | 'later' | 'prices';

/** Lines drawn before "Show all". */
const FIRST = 7;

/** The place a line leaves behind when it is marked done, and what it was called. */
interface Ghost {
  id: string;
  at: number;
  title: string;
}

function DoneInPlace({ ghost, onUndo }: { ghost: Ghost; onUndo: () => unknown }) {
  return (
    <li className="nt-ghost" data-key={`done-${ghost.id}`}>
      <span role="status" className="min-w-0 break-words">
        <b>Done.</b> {ghost.title}
      </span>
      <Answer run={onUndo} busy="Reopening…" done="Open again" className="nt-btn">
        Undo
      </Answer>
    </li>
  );
}

export interface NotificationsNextProps {
  /** Force the Warm Charcoal ground regardless of app theme (ADR 0042). */
  ground?: 'charcoal';
}

/** Keyed by the house: an open line, a search or an Undo of the last house must not outlive a restaurant switch. */
export default function NotificationsNext(props: NotificationsNextProps) {
  const { activeRestaurantId } = useAuth();
  return <Book key={activeRestaurantId} {...props} />;
}

function Book({ ground }: NotificationsNextProps) {
  const data = useNotificationsNextData();
  // The two price boxes state the house's buying position, and the server
  // keeps that to owners and managers: GET /vendor-intel/below-average,
  // /price-index/me and /commodity-index/me are @Roles("owner", "manager").
  // A staff member's page asked anyway and drew three 403s as failed reads
  // (merge train B5 walk). The boxes are mounted, and so read, only for an
  // owner or a manager; an unknown role is staff, as the server treats it
  // (the receipts money card's rule, B1 3fd6f69c9).
  const { activeRole, user } = useAuth();
  const houseRole = (activeRole ?? user?.role ?? '').toLowerCase();
  const mayReadPrices = houseRole === 'owner' || houseRole === 'manager';
  /** The held low-stock queue — its own read, its own three states. */
  const held = useHeldLowStock();
  const location = useLocation();
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('needs');
  const [all, setAll] = useState(false);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [ghost, setGhost] = useState<Ghost | null>(null);
  /** The keyboard cursor's id — j/k move it, e and s act on it. */
  const [cursor, setCursor] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement | null>());

  // The header bell hands over one line to open (Header.tsx:191,226).
  const wanted = (location.state as { selectedNotificationId?: string } | null)
    ?.selectedNotificationId;
  /** Where the bell's line was shown; 'left' once a person has done something else. */
  const landed = useRef<string | null>(null);
  const stopFollowing = () => {
    if (landed.current) landed.current = 'left';
  };

  /**
   * The book after the two SCREEN-side narrowings — the search and the sleep.
   * The register-side ones (type, status, day) have already happened by the
   * time these rows exist, which is why the counts printed beside each control
   * mean different things and are labelled apart.
   */
  const visible = useMemo(
    () => data.stack.items.filter((n) => matchesQuery(n, query)),
    [data.stack.items, query],
  );

  const bands = useMemo(() => {
    const drafts: Notification[] = [];
    const needs: Notification[] = [];
    const ruled: Notification[] = [];
    const sleeping: Notification[] = [];
    for (const n of visible) {
      const status = String(n.status);
      if (status === 'unread' && data.asleep.has(n.id)) {
        sleeping.push(n);
      } else if (status === 'unread') {
        if (isHouseActed(n)) drafts.push(n);
        else needs.push(n);
      } else {
        ruled.push(n);
      }
    }
    const age = (n: Notification) => new Date(n.timestamp ?? n.createdAt).getTime() || 0;
    const urgent = (n: Notification) => (n.priority === 'critical' || n.priority === 'high' ? 0 : 1);
    // Urgent first, then oldest first: the sidebar's promise, inside each half.
    needs.sort((a, b) => urgent(a) - urgent(b) || age(a) - age(b));
    ruled.sort((a, b) => age(b) - age(a));
    drafts.sort((a, b) => age(a) - age(b));
    sleeping.sort((a, b) => age(a) - age(b));
    return { drafts, needs, ruled, sleeping };
  }, [visible, data.asleep]);

  // Bring the line the bell chose into view: past any filter, on the tab that
  // holds it, past the first seven, once for each time it was chosen. The bell
  // marks it read as it opens this page, so it may move to Done a moment later:
  // it is followed there until a person touches the page.
  const { filters, setFilters } = data;
  const holds = !wanted
    ? null
    : bands.ruled.some((n) => n.id === wanted)
      ? 'done'
      : bands.sleeping.some((n) => n.id === wanted)
        ? 'later'
        : bands.needs.some((n) => n.id === wanted) || bands.drafts.some((n) => n.id === wanted)
          ? 'needs'
          : null;
  useEffect(() => {
    if (!wanted) return;
    landed.current = null;
    setOpenId(wanted);
    setQuery('');
    if (filters.type || filters.status || filters.day) setFilters({ type: null, status: null, day: null });
    // Only a new choice from the bell clears the filters, never a later filter.
  }, [wanted, location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!wanted || !holds || landed.current === holds || landed.current === 'left') return;
    landed.current = holds;
    setTab(holds);
    setAll(true);
    setCursor(holds === 'later' ? null : wanted);
    const id = requestAnimationFrame(() => {
      const el = rowRefs.current.get(wanted);
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(id);
  }, [wanted, holds, location.key]);
  const pickTab = useCallback((next: Tab) => {
    landed.current = 'left';
    setTab(next);
  }, []);

  /** The order j and k walk: the lines of the open tab, top to bottom. */
  const walk = useMemo(
    () => (tab === 'done' ? bands.ruled : tab === 'needs' ? [...bands.needs, ...bands.drafts] : []),
    [bands, tab],
  );

  const dueBack = useMemo(
    () => new Map(data.snoozes.map((r) => [r.id, r.until])),
    [data.snoozes],
  );

  const registerTally = useMemo(() => {
    const counts = new Map<string, { open: number; all: number }>();
    for (const n of visible) {
      const k = kindOf(n.type);
      const cur = counts.get(k) ?? { open: 0, all: 0 };
      cur.all += 1;
      if (String(n.status) === 'unread') cur.open += 1;
      counts.set(k, cur);
    }
    return KIND_ORDER.map((k) => ({ kind: k, ...(counts.get(k) ?? { open: 0, all: 0 }) })).filter(
      (r) => r.all > 0,
    );
  }, [visible]);

  const { markRead } = data;
  const markDone = useCallback(
    (n: Notification) => {
      const at = bands.needs.findIndex((x) => x.id === n.id);
      setGhost(at === -1 ? null : { id: n.id, at, title: plainText(n.title) || 'Untitled entry' });
      return markRead(n.id);
    },
    [bands.needs, markRead],
  );
  // The way back stays for eight seconds, then the list closes over it.
  useEffect(() => {
    if (!ghost) return;
    const t = setTimeout(() => setGhost(null), 8000);
    return () => clearTimeout(t);
  }, [ghost]);

  /**
   * j / k / e / s — the four keys an inbox is expected to have.
   *
   * The vocabulary is Linear's, because that is the one operators already know
   * (`J`/`K` to move, https://linear.app/docs/inbox), with `e` for the action
   * this book actually performs — marking a line done — and `s` for sleep. Two
   * house rules apply on top:
   *
   *   • a key never does something irreversible. `e` marks done (undone by
   *     Reopen), `s` puts down for an hour (undone by Bring it back). Delete
   *     and archive are deliberately NOT bound: a keystroke should not be able
   *     to destroy a record.
   *   • a key never fires while the reader is typing. The search box is an
   *     input, and an inbox that starts archiving because someone searched for
   *     "sancerre" is the classic version of this bug.
   */
  const move = useCallback(
    (delta: number) => {
      if (walk.length === 0) return;
      const at = cursor === null ? -1 : walk.findIndex((n) => n.id === cursor);
      const next = Math.min(walk.length - 1, Math.max(0, at + delta));
      const id = walk[at === -1 && delta < 0 ? walk.length - 1 : next]?.id ?? null;
      setCursor(id);
      setAll(true);
      // `scrollIntoView` is not universally implemented (jsdom has no layout,
      // and neither do some embedded webviews). Keeping the cursor is the
      // behaviour; scrolling to it is a courtesy that must not throw.
      const el = id ? rowRefs.current.get(id) : null;
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' });
      }
    },
    [walk, cursor],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        !!el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable);
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/' && !typing) {
        e.preventDefault();
        setFinding(true);
        requestAnimationFrame(() => requestAnimationFrame(() => searchRef.current?.focus()));
        return;
      }
      if (typing) {
        if (e.key === 'Escape') (el as HTMLInputElement).blur();
        return;
      }
      stopFollowing();
      const row = cursor ? walk.find((n) => n.id === cursor) : null;
      switch (e.key) {
        case 'j':
          e.preventDefault();
          move(1);
          break;
        case 'k':
          e.preventDefault();
          move(-1);
          break;
        case 'e':
          if (!row) return;
          e.preventDefault();
          // A refusal is said by the page's own failure line.
          void Promise.resolve(String(row.status) === 'unread' ? markDone(row) : data.markUnread(row.id)).catch(() => undefined);
          break;
        case 's':
          if (!row || String(row.status) !== 'unread') return;
          e.preventDefault();
          data.snooze(row.id, DURATIONS[0].ms);
          break;
        case 'Enter':
        case 'o':
          if (!row) return;
          e.preventDefault();
          setOpenId((cur) => (cur === row.id ? null : row.id));
          break;
        case 'Escape':
          setCursor(null);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [walk, cursor, move, data, markDone]);

  // A cursor pointing at a line that has left the page is no cursor at all.
  useEffect(() => {
    if (cursor && !walk.some((n) => n.id === cursor)) setCursor(null);
  }, [walk, cursor]);

  const ready = data.book.register.state === 'ready';
  const failure = data.book.register.state === 'unreadable' ? data.book.register.failure : null;

  // A held read that hangs must not hide the lines that did arrive.
  const heldIn = useSettled(held.state !== 'loading');
  const settled = (ready || failure !== null) && heldIn;

  const narrowed = [
    data.filters.type && (TYPE_CHOICES.find((c) => c.type === data.filters.type)?.label ?? data.filters.type),
    data.filters.status && { unread: 'open', read: 'done', archived: 'archived' }[data.filters.status as string],
    data.filters.day,
    query.trim() && `“${query.trim()}”`,
  ].filter(Boolean) as string[];

  const needCount = ready ? bands.needs.length + bands.drafts.length : null;

  let standing: string;
  if (failure) {
    standing = 'Not known: the book could not be read.';
  } else if (!ready) {
    standing = 'Opening the book…';
  } else if ((needCount ?? 0) === 0) {
    // An empty list under a filter says nothing about the lines it hides.
    standing = narrowed.length > 0 ? 'Nothing in this view needs you.' : 'Nothing needs you.';
  } else {
    standing = `${needCount} ${needCount === 1 ? 'line needs' : 'lines need'} you.`;
  }

  // A line that came back (a failed write) is a line again, not a place it left.
  const left = ghost && !bands.needs.some((n) => n.id === ghost.id) ? ghost : null;
  const shown = all ? bands.needs : bands.needs.slice(0, FIRST);
  const listRef = useReflow<HTMLUListElement>(
    [...shown.map((n) => n.id), left ? `done-${left.id}` : ''].join(','),
  );

  const options: SlidingPillOption<Tab>[] = [
    { value: 'needs', label: 'Needs you', count: needCount == null ? EM : String(needCount) },
    { value: 'done', label: 'Done', count: ready ? String(bands.ruled.length) : EM },
  ];
  if (bands.sleeping.length > 0 || tab === 'later')
    options.push({ value: 'later', label: 'Put off', count: String(bands.sleeping.length) });
  if (mayReadPrices) options.push({ value: 'prices', label: 'Prices' });

  const isNew = ready && data.book.total === 0 && narrowed.length === 0;

  const line = (n: Notification, extra: Partial<Parameters<typeof BookRow>[0]>) => (
    <BookRow
      key={n.id}
      row={n}
      folded={data.stack.foldedById[n.id] ?? 0}
      fold={data.folds[n.id]}
      open={openId === n.id}
      selected={cursor === n.id}
      rowRef={(el) => rowRefs.current.set(n.id, el)}
      onToggle={() => setOpenId(openId === n.id ? null : n.id)}
      {...extra}
    />
  );
  const needRows = shown.map((n) =>
    line(n, {
      onRuleOff: () => markDone(n),
      onSnooze: (ms) => data.snooze(n.id, ms),
      onArchive: () => data.archive(n.id),
      onDelete: () => data.remove(n.id),
    }),
  );
  if (left) {
    needRows.splice(
      Math.min(left.at, needRows.length),
      0,
      <DoneInPlace
        key={`done-${left.id}`}
        ghost={left}
        onUndo={async () => {
          await data.markUnread(left.id);
          setGhost(null);
        }}
      />,
    );
  }
  const firstLine = bands.needs[0];
  const heldFirst = held.state === 'ready' && held.view.summary.critical > 0;

  const readBack = ready && data.book.hasMore && (
    <Answer run={data.readFurtherBack} busy="Reading…" done="Read" className="nt-link">
      Read further back
    </Answer>
  );

  return (
    <div
      className="mudavym min-h-full"
      onClickCapture={stopFollowing}
      data-ground={ground}
      style={{ background: 'var(--paper-0)', color: 'var(--ink-1)', fontFamily: SANS }}
    >
      <div className="nt-page">
        <PageHead
          title="Notifications"
          status={standing}
          action={
            firstLine && tab === 'needs' ? (
              <button
                type="button"
                className="nt-btn nt-btn--main mdv-press"
                onClick={() => {
                  setOpenId(firstLine.id);
                  setCursor(firstLine.id);
                }}
              >
                Start with the first
              </button>
            ) : data.book.register.state === 'loading' && tab === 'needs' ? (
              // Holds its place, so Find does not jump when the lines arrive.
              <button type="button" className="nt-btn nt-btn--main" style={{ visibility: 'hidden' }} tabIndex={-1} aria-hidden>
                Start with the first
              </button>
            ) : null
          }
          more={
            <button
              type="button"
              className="nt-btn mdv-press"
              aria-expanded={finding}
              onClick={() => setFinding((v) => !v)}
            >
              <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />
              Find
            </button>
          }
        >
          <SlidingPill<Tab> role="tablist" ariaLabel="Which lines" value={tab} onChange={pickTab} options={options} />
        </PageHead>

        <Collapse open={finding} unmountWhenClosed>
          <div className="nt-card mb-6">
            <BookFilterBar
              filters={data.filters}
              onFilters={(next) => {
                data.setFilters(next);
                // A status names one of the lists, so show that list.
                if (next.status !== data.filters.status) pickTab(!next.status || next.status === 'unread' ? 'needs' : 'done');
              }}
              query={query}
              onQuery={setQuery}
              matching={ready ? visible.length : null}
              registerTotal={ready ? data.book.total : null}
              searchRef={searchRef}
            />
            <div className="mt-4">
              <NoteDays
                cells={data.days}
                month={data.month}
                onMonth={data.setMonth}
                selected={data.filters.day}
                onSelect={(day) => data.setFilters({ ...data.filters, day })}
                selectedTotal={data.book.total}
                busy={data.refreshing}
                filtered={data.filters.type !== null || data.filters.status !== null}
              />
            </div>
          </div>
        </Collapse>

        {narrowed.length > 0 && (
          <p className="nt-note" role="status">
            Showing only <b>{narrowed.join(' · ')}</b>.{' '}
            <button
              type="button"
              className="nt-link"
              onClick={() => {
                setQuery('');
                data.setFilters({ type: null, status: null, day: null });
              }}
            >
              Show everything
            </button>
          </p>
        )}

        {failure && (
          <div role="alert" className="nt-card flex flex-wrap items-center justify-between gap-4">
            <span className="inline-flex min-w-0 items-start gap-2 text-[14px]">
              <TriangleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
              <span>
                {failure.forbidden
                  ? `The notifications register refused this account (${failure.status ?? 'refused'}). Retrying will not change that — an owner or manager account can read it.`
                  : `The notifications register could not be read (${failure.message}). The book is unknown, not empty.`}
              </span>
            </span>
            {!failure.forbidden && (
              <Answer leaves run={data.refresh} why={null} busy="Reading…" failed="Still not read" className="nt-btn nt-btn--soft">
                <RotateCw size={16} strokeWidth={1.75} aria-hidden />
                Try again
              </Answer>
            )}
          </div>
        )}

        {data.failureNote && (
          <p role="status" className="nt-note mt-2" style={{ color: 'var(--ink-2)' }}>
            {data.failureNote}
          </p>
        )}

        {data.woke.length > 0 && (
          <p role="status" className="nt-note mt-2">
            {data.woke.length} {data.woke.length === 1 ? 'line has' : 'lines have'} come back:{' '}
            {wokeWords(data.woke)}.
          </p>
        )}

        {tab === 'needs' && (
          // Drawn at once, when both reads are in: the held band stands above
          // the lines or below them by what it holds, and must not push them.
          <Arriving
            ready={settled}
            shape={<SkeletonRows rows={10} rowHeight={65} />}
            label="Reading the book and the low-stock wines held for the digest."
          >
            {/* A held critical is a stockout nobody has heard of: it is read first
                (founder, 2026-09-26, round 8). With none, the band waits below. */}
            {heldFirst && <HeldBand held={held} />}
            <section aria-label="Needs you" className={heldFirst ? 'nt-section' : undefined}>
              {heldFirst && <h2 className="nt-h2">New lines</h2>}
              {ready && bands.needs.length === 0 && !left && (
                <>
                  <p className="nt-note mt-2">
                    {isNew
                      ? 'Low stock, deliveries and vendor mail show up here once Mudavym knows your menu.'
                      : narrowed.length > 0
                        ? 'No open line matches. Others may be hidden by what you are showing.'
                        : 'Nothing here. New lines land here the moment they are written.'}
                  </p>
                  {isNew && mayReadPrices && (
                    <Link to={houseRole === 'manager' ? '/menu' : '/get-started'} className="nt-btn nt-btn--main mt-4">
                      Read your menu
                    </Link>
                  )}
                </>
              )}
              <ul ref={listRef} className="nt-list">
                {needRows}
              </ul>
              <div className="flex flex-wrap items-center gap-x-6">
                {bands.needs.length > FIRST && (
                  <button type="button" className="nt-link" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                    {all ? 'Show fewer' : `Show all ${bands.needs.length}`}
                  </button>
                )}
                {bands.needs.length > 0 && (
                  <Answer
                    run={data.markAllRead}
                    why={null}
                    busy="Marking them done…"
                    title="Every unread line in THIS restaurant's book, including pages not on screen. No other restaurant is touched."
                    className="nt-link"
                  >
                    Mark every open line done
                  </Answer>
                )}
                {readBack}
              </div>
            </section>

            <HouseBand drafts={bands.drafts} bookUnreadable={failure !== null} onRuleOff={data.markRead} />

            {!heldFirst && <HeldBand held={held} />}
          </Arriving>
        )}

        {tab === 'done' && (
          <section aria-label="Done">
            {ready && bands.ruled.length === 0 && (
              <p className="nt-note mt-2">
                {narrowed.length > 0
                  ? 'No done line matches what you are showing.'
                  : 'Nothing has been marked done on this page yet.'}
              </p>
            )}
            <ul className="nt-list">
              {bands.ruled.map((n) =>
                line(n, { subdued: true, onReopen: () => data.markUnread(n.id), onDelete: () => data.remove(n.id) }),
              )}
            </ul>
            {readBack}
          </section>
        )}

        {tab === 'later' && (
          <section aria-label="Put off for now">
            {bands.sleeping.length === 0 ? (
              <p className="nt-note mt-2">Nothing is put off.</p>
            ) : (
              <>
                <p className="nt-note">
                  Asleep in this browser only: another device still shows{' '}
                  {bands.sleeping.length === 1 ? 'it' : 'them'}. Each comes back when its time is up, or
                  sooner if it happens again.
                </p>
                <ul className="nt-list">
                  {bands.sleeping.map((n) =>
                    line(n, {
                      subdued: true,
                      asleepUntil: dueBack.get(n.id) ?? null,
                      onWake: () => data.wake(n.id),
                      onRuleOff: () => data.markRead(n.id),
                    }),
                  )}
                </ul>
                <button type="button" onClick={data.wakeAll} className="nt-btn mt-4">
                  Bring them all back
                </button>
              </>
            )}
          </section>
        )}

        {/* Mounted, and so read, only for a role the server answers. */}
        {tab === 'prices' && mayReadPrices && (
          <section aria-label="Prices" className="grid gap-6">
            <MarketPricePanel />
            <MarketIndexPanel />
          </section>
        )}

        <div className="nt-section">
          <Why label="About this page">
            {ready && registerTally.length === 0 && <p>The book is open and empty.</p>}
            {registerTally.length > 0 && (
              <dl className="nt-facts mb-4">
                {registerTally.map((r) => {
                  const Mark = iconForKind(r.kind);
                  return (
                    <div key={r.kind}>
                      <dt className="inline-flex items-center gap-2">
                        <Mark size={16} strokeWidth={1.75} aria-hidden />
                        {r.kind}
                      </dt>
                      <dd>
                        {r.open} open of {r.all}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
            <p className="nt-note">
              {ready ? (
                <>
                  Showing {visible.length} of {data.book.total === null ? EM : data.book.total} lines the
                  register holds{data.book.hasMore ? '; older pages are further back.' : '.'}
                  {data.stack.foldedCount > 0 &&
                    ` ${data.stack.foldedCount} repeat${data.stack.foldedCount === 1 ? '' : 's'} folded into the ${data.stack.foldedCount === 1 ? 'line it repeats' : 'lines they repeat'}.`}
                </>
              ) : (
                'How much of the book is on screen is not known yet.'
              )}{' '}
              It is re-read every {POLL_MS / 1000} seconds while open; last read{' '}
              <span className="nt-num">
                {data.lastReadAt
                  ? data.lastReadAt.toLocaleTimeString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : EM}
              </span>
              {data.refreshing ? ', reading now' : ''}.
            </p>
            <Answer
              run={() => Promise.all([data.refresh(), held.refresh()])}
              busy="Reading…"
              done="Read"
              className="nt-btn mb-4 mt-2"
            >
              <RotateCw size={16} strokeWidth={1.75} aria-hidden />
              Read it now
            </Answer>
            <h3 className="nt-h3 mb-2">On a keyboard</h3>
            <dl className="nt-keys">
              {[
                ['j / k', 'move down and up'],
                ['Enter', 'open the line'],
                ['e', 'mark it done, or reopen it'],
                ['s', `put it off for ${DURATIONS[0].label}`],
                ['/', 'search'],
              ].flatMap(([k, what]) => [<dt key={k}>{k}</dt>, <dd key={`${k}-what`}>{what}</dd>])}
            </dl>
            <p className="nt-note mt-2">
              No key archives or deletes. This page records what the house noticed; it never places an
              order or sends a mail on your behalf.
            </p>
          </Why>
        </div>
      </div>
    </div>
  );
}

/** Why lines came back, naming only the reasons that happened. */
function wokeWords(woke: ReadonlyArray<{ reason: string }>): string {
  const n = (reason: string) => woke.filter((w) => w.reason === reason).length;
  return [
    n('activity') > 0 && `${n('activity')} happened again`,
    n('deadline') > 0 && `${n('deadline')} reached the time you set`,
    n('settled') > 0 && `${n('settled')} dealt with elsewhere`,
  ]
    .filter(Boolean)
    .join(', ');
}

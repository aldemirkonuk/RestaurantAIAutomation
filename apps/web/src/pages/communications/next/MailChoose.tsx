/**
 * Choose many waiting people and say "No reply needed" once (r114 mail-gap g4).
 *
 * In the Waiting view an owner or manager presses Choose: each person row turns
 * into a checkbox (the whole row is the box, 44 px tall on a coarse pointer). A
 * bar under the chips says "6 chosen · No reply needed · Cancel". After the press
 * the chosen rows fade out (opacity 1 to 0, 120 ms ease-in, `.mail-leave`) and
 * are then dropped in one commit; nothing animates height (ADR 0112), and under
 * reduced motion they are dropped at once. A reserved one-line slot then says
 * "6 people need no reply · Undo" for 8 s. Escape leaves Choose.
 *
 * Session's calls (founder delegated 2026-11-07):
 * - The bar has no "Not now…": Not now is one thread's (it needs the thread's
 *   key and the house clock), and a person may have several waiting threads.
 *   Rejected: putting off every waiting thread of each chosen person, which
 *   would need its own SQL and a second undo; it is a later item if asked.
 * - Undo takes back the ids the press marked, never "the person": a mark the
 *   house made letter by letter before is left as it was.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../services/api/client';
import { prefersReducedMotion } from './mail-motion';
import { useHouse } from './useMailData';

export const LEAVE_MS = 120;
export const UNDO_MS = 8_000;
export const CHOOSE_MAX = 50;

type Marked = { marked: Record<string, string[]>; people: number };

interface ChooseState {
  choosing: boolean;
  chosen: ReadonlySet<string>;
  /** Rows fading out after the press. */
  leaving: ReadonlySet<string>;
  /** Rows dropped until the list is read again (or Undo). */
  gone: ReadonlySet<string>;
  toggle: (key: string) => void;
}

const ChooseContext = createContext<ChooseState | null>(null);

/** The row's part: null when the list is not in Choose. */
export function useChooseRow(key: string) {
  const c = useContext(ChooseContext);
  if (!c) return null;
  return {
    choosing: c.choosing,
    checked: c.chosen.has(key),
    leaving: c.leaving.has(key),
    toggle: () => c.toggle(key),
  };
}

/** Keys the list must not draw (pressed away, not yet read again). */
export function useGoneKeys(): ReadonlySet<string> {
  return useContext(ChooseContext)?.gone ?? EMPTY;
}
const EMPTY: ReadonlySet<string> = new Set();

function errorWords(e: unknown): string {
  const m = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof m === 'string' && m ? m : 'Nothing was marked. Try again.';
}

export function peopleWords(n: number): string {
  return n === 1 ? '1 person needs no reply' : `${n} people need no reply`;
}

/**
 * Holds the Choose state for the Waiting view and draws the bar and the Undo
 * line. `enabled` is "owner or manager, in the Waiting view": anything else
 * leaves Choose.
 */
export function MailChoose({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const house = useHouse();
  const qc = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [undo, setUndo] = useState<{ ids: string[]; people: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const later = useCallback((ms: number, f: () => void) => {
    const t = setTimeout(() => {
      timers.current.delete(t);
      f();
    }, ms);
    timers.current.add(t);
  }, []);
  useEffect(() => {
    const open = timers.current;
    return () => open.forEach(clearTimeout);
  }, []);

  const reread = useCallback(() => {
    for (const root of ['mail-people', 'mail-summary', 'mail-threads', 'mail-thread']) {
      void qc.invalidateQueries({ queryKey: [root, house] });
    }
  }, [qc, house]);

  const leave = useCallback(() => {
    setChoosing(false);
    setChosen(new Set());
    setFailed(null);
  }, []);
  useEffect(() => {
    if (!enabled) leave();
  }, [enabled, leave]);
  useEffect(() => {
    if (!choosing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        leave();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [choosing, leave]);

  const mark = useMutation<Marked, unknown, string[]>({
    mutationFn: async (keys) => (await apiClient.post<Marked>('/mail/people/no-reply-needed', { keys })).data,
    onSuccess: (answer, keys) => {
      const ids = Object.values(answer.marked).flat();
      const out = new Set(keys);
      setChoosing(false);
      setChosen(new Set());
      setFailed(null);
      setUndo({ ids, people: answer.people });
      // The lists are read again only once the rows have left: a read landing mid-fade would cut it.
      if (prefersReducedMotion()) {
        setGone(out);
        reread();
      } else {
        setLeaving(out);
        later(LEAVE_MS, () => {
          // One commit: the faded rows are dropped together.
          setLeaving(new Set());
          setGone(out);
          reread();
        });
      }
      later(UNDO_MS, () => {
        setUndo((u) => (u && u.ids === ids ? null : u));
        setGone(new Set());
      });
    },
    onError: (e) => setFailed(errorWords(e)),
  });
  const unmark = useMutation<unknown, unknown, string[]>({
    mutationFn: async (ids) => (await apiClient.delete('/mail/people/no-reply-needed', { data: { ids } })).data,
    onSuccess: () => {
      setUndo(null);
      setGone(new Set());
      reread();
    },
    onError: (e) => setFailed(errorWords(e).replace('Nothing was marked.', 'Nothing was taken back.')),
  });

  const toggle = useCallback((key: string) => {
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else if (next.size < CHOOSE_MAX) next.add(key);
      return next;
    });
  }, []);
  const state = useMemo<ChooseState>(
    () => ({ choosing, chosen, leaving, gone, toggle }),
    [choosing, chosen, leaving, gone, toggle],
  );

  return (
    <ChooseContext.Provider value={state}>
      {enabled && (
        // One line held from first paint, so the bar, the Undo line and a failure never move the list.
        <div data-testid="choose-slot" className="flex flex-wrap items-center gap-x-3" style={{ minHeight: 28, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
          {choosing ? (
            <>
              <span role="status" data-testid="choose-count">
                {chosen.size} chosen
              </span>
              <button
                type="button"
                data-testid="choose-no-reply"
                disabled={chosen.size === 0 || mark.isPending}
                onClick={() => mark.mutate([...chosen])}
                className={ACT}
                style={LINK}
              >
                {mark.isPending ? 'Saving…' : 'No reply needed'}
              </button>
              <button type="button" data-testid="choose-cancel" onClick={leave} className={ACT} style={LINK}>
                Cancel
              </button>
            </>
          ) : undo ? (
            <span role="status" data-testid="choose-undo-line" className="mail-fade-in">
              {undo.people === 0 ? 'Nobody chosen was still waiting' : peopleWords(undo.people)}
              {undo.ids.length > 0 && (
                <>
                  {' · '}
                  <button type="button" data-testid="choose-undo" disabled={unmark.isPending} onClick={() => unmark.mutate(undo.ids)} className={ACT} style={LINK}>
                    {unmark.isPending ? 'Taking it back…' : 'Undo'}
                  </button>
                </>
              )}
            </span>
          ) : (
            <button type="button" data-testid="choose-start" onClick={() => setChoosing(true)} className={ACT} style={LINK}>
              Choose
            </button>
          )}
          {failed && (
            <span role="alert" style={{ color: 'var(--alarm-deep, #8C3322)' }}>
              {failed}
            </span>
          )}
        </div>
      )}
      {children}
    </ChooseContext.Provider>
  );
}

const ACT = 'max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px]';
const LINK = {
  border: 'none',
  background: 'transparent',
  padding: 0,
  font: 'inherit',
  color: 'var(--ink-1, #2A251E)',
  textDecoration: 'underline',
  textUnderlineOffset: 3,
  cursor: 'pointer',
} as const;

/** The box drawn at the start of a row in Choose; the row button itself is the checkbox. */
export function ChooseBox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-testid="choose-box"
      style={{
        display: 'inline-grid',
        placeItems: 'center',
        width: 16,
        height: 16,
        border: '1.5px solid var(--ink-2, #4F473C)',
        borderRadius: 3,
        background: checked ? 'var(--ink-1, #2A251E)' : 'transparent',
        color: 'var(--paper-0, #FBF8F2)',
        fontSize: 11,
        lineHeight: 1,
      }}
    >
      {checked ? '✓' : ''}
    </span>
  );
}

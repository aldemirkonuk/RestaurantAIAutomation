/**
 * Who has this thread, and the acts on it (r111 mail-gap g2; web r112 mail-fix).
 *
 * An owner or a manager sees:
 *   nobody has it         -> "Take it"                 · "Give to…"
 *   they have it          -> "You have it" · "Give to…" · "Let it go"
 *   someone else has it   -> "Ayşe has it" · "Take it over" · "Give to…"
 * Staff see the name only ("Ayşe has it"), never an act. A thread whose holder
 * could not be read (heldBy absent) draws nothing.
 *
 * "Take it" that finds someone has it now (409 HELD_BY_OTHER) says who, and
 * the thread is read again, so the act becomes "Take it over" only after the
 * name is shown. A take-over, a give and a let-go name the holder the screen
 * showed (`expect`), so a stale screen moves nothing.
 *
 * Motion (MOTIONS.md, ADR 0112): the line enters with mail-fade-in (160 ms,
 * opacity only) when the holder changes; no slide, no exit, and nothing at all
 * under reduced motion. The "Give to…" list opens and closes without motion.
 */
import { useEffect, useRef, useState } from 'react';
import { SANS } from './cm-format';
import { heldByWords, type MailHeldBy } from './mail-format';
import { prefersReducedMotion } from './mail-motion';
import { heldByOther, useHoldPeople, useThreadHold } from './useMailHold';

const ACT = {
  fontSize: 12,
  fontWeight: 600,
  padding: '6px 12px',
  borderRadius: 8,
  border: '1px solid var(--rule, rgba(33,28,22,.14))',
  background: 'transparent',
  color: 'var(--ink-2, #4F473C)',
  cursor: 'pointer',
} as const;

function failWords(err: unknown): string {
  const other = heldByOther(err);
  if (other) return `${other.name ?? 'Someone in the house'} has it now. Nothing was changed.`;
  const status = (err as { response?: { status?: unknown } } | null)?.response?.status;
  if (status === 403) return 'Only an owner or a manager can take a thread or give it to someone.';
  if (typeof status !== 'number') return 'No answer. Check the connection, then try again. Nothing was changed.';
  return 'Who has this thread could not be changed just now. Nothing was changed.';
}

export function MailThreadHold({
  threadKey,
  personKey,
  heldBy,
  canDecide,
}: {
  threadKey: string;
  personKey: string | null;
  /** Absent: unread, draw nothing. Null: nobody has it. */
  heldBy: MailHeldBy | null | undefined;
  /** Owner or manager of this house. */
  canDecide: boolean;
}) {
  const hold = useThreadHold(threadKey, personKey);
  const [giving, setGiving] = useState(false);
  const people = useHoldPeople(giving && canDecide);
  const listRef = useRef<HTMLUListElement | null>(null);
  const giveRef = useRef<HTMLButtonElement | null>(null);
  const lineRef = useRef<HTMLSpanElement | null>(null);
  const takeRef = useRef<HTMLButtonElement | null>(null);
  // The button that was pressed is disabled while the act runs and may be gone after it (Take it, Let it
  // go), which drops the keyboard to <body>. When the act settles, focus lands on the line that says who
  // has the thread, or on Take it when nobody does.
  const refocus = useRef<{ from: string | null } | null>(null);

  // A new thread starts with no list open and no old failure.
  useEffect(() => {
    setGiving(false);
    hold.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadKey, personKey]);

  useEffect(() => {
    if (giving && people.data) listRef.current?.querySelector('button')?.focus();
  }, [giving, people.data]);

  const settled = !hold.isPending;
  const nowBy = heldBy?.by ?? null;
  const failed = hold.isError;
  useEffect(() => {
    const was = refocus.current;
    if (!was || !settled) return;
    // Wait for the thread to be read again (the holder changes), or for the act to have failed.
    if (nowBy === was.from && !failed) return;
    refocus.current = null;
    (lineRef.current ?? takeRef.current)?.focus();
  }, [settled, nowBy, failed]);

  if (heldBy === undefined || !personKey) return null;
  if (!canDecide && !heldBy) return null;

  const fade = prefersReducedMotion() ? undefined : 'mail-fade-in';
  const busy = hold.isPending;
  const act = (v: Parameters<typeof hold.mutate>[0]) => {
    refocus.current = { from: heldBy?.by ?? null };
    hold.mutate(v);
  };
  const line = heldBy ? (
    <span
      key={heldBy.by}
      ref={lineRef}
      tabIndex={-1}
      data-testid="thread-held-by"
      className={fade}
      style={{ fontFamily: SANS, fontSize: 12.5, color: heldBy.mine ? 'var(--seal-deep, #14515C)' : 'var(--ink-2, #4F473C)' }}
    >
      {heldByWords(heldBy)}
    </span>
  ) : null;

  if (!canDecide) {
    return (
      <div data-testid="thread-hold" className="flex flex-wrap items-center gap-2">
        {line}
      </div>
    );
  }

  const closeList = () => {
    setGiving(false);
    giveRef.current?.focus();
  };
  const others = (people.data ?? []).filter((p) => p.userId !== heldBy?.by);

  return (
    <div data-testid="thread-hold" className="flex flex-wrap items-center gap-2">
      {line}
      {!heldBy && (
        <button type="button" ref={takeRef} data-testid="thread-take" className="max-sm:min-h-[44px]" style={ACT} disabled={busy} onClick={() => act({ kind: 'take' })}>
          Take it
        </button>
      )}
      {heldBy && !heldBy.mine && (
        <button
          type="button"
          data-testid="thread-take-over"
          className="max-sm:min-h-[44px]"
          style={ACT}
          disabled={busy}
          onClick={() => act({ kind: 'take_over', expect: heldBy.by })}
        >
          Take it over
        </button>
      )}
      <button
        type="button"
        ref={giveRef}
        data-testid="thread-give"
        className="max-sm:min-h-[44px]"
        style={ACT}
        aria-expanded={giving}
        aria-controls="thread-give-list"
        disabled={busy}
        onClick={() => setGiving((g) => !g)}
      >
        Give to…
      </button>
      {heldBy?.mine && (
        <button
          type="button"
          data-testid="thread-let-go"
          className="max-sm:min-h-[44px]"
          style={ACT}
          disabled={busy}
          onClick={() => act({ kind: 'let_go', expect: heldBy.by })}
        >
          Let it go
        </button>
      )}
      {giving && (
        <div style={{ flexBasis: '100%' }}>
          {people.isError ? (
            <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              Who it can be given to could not be read just now. Nothing was changed.
            </p>
          ) : !people.data ? (
            <p role="status" style={{ margin: 0, fontSize: 12, color: 'var(--ink-3, #7C7365)' }}>
              Reading who it can be given to…
            </p>
          ) : others.length === 0 ? (
            <p role="status" style={{ margin: 0, fontSize: 12, color: 'var(--ink-3, #7C7365)' }}>
              Nobody else in the house is an owner or a manager.
            </p>
          ) : (
            <ul
              id="thread-give-list"
              ref={listRef}
              aria-label="Give this thread to"
              className="flex flex-wrap gap-2"
              style={{ listStyle: 'none', margin: 0, padding: 0 }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  closeList();
                }
              }}
            >
              {others.map((p) => (
                <li key={p.userId}>
                  <button
                    type="button"
                    data-testid="thread-give-to"
                    className="max-sm:min-h-[44px]"
                    style={ACT}
                    onClick={() => {
                      act({ kind: 'give', to: p.userId, expect: heldBy ? heldBy.by : null });
                      setGiving(false);
                    }}
                  >
                    {p.name ?? 'An unnamed manager'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {hold.isError && (
        <p role="alert" data-testid="thread-hold-failed" style={{ flexBasis: '100%', margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
          {failWords(hold.error)}
        </p>
      )}
    </div>
  );
}

/**
 * What this phone still holds: door counts not on the server yet, in the three
 * states a person must tell apart.
 *
 *   queued   will send itself; how often it tried and what failed last.
 *   parked   the server refused it for good: "Not sent", with the reason, and
 *            Send again (refused only) or Discard, which asks first because
 *            the count exists nowhere else (ADR 0241 amendment).
 *   dropped  a record from before parking existed. The count is gone; it stays
 *            pinned by name until a person says it is handled.
 *
 * A storage read that throws is "unknown", never an empty queue.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { animate, settle, stamp, useReducedMotion } from '@/lib/mudavym/motion';
import { ActGlyph } from '@/components/mudavym/ActGlyph';
import { useAct } from '@/components/mudavym/useAct';
import { PressAct } from './PressAct';
import { EM, fmtDate } from './rc-format';
import type { OutboxData, QueuedReceiptVM } from './useReceivingNextData';

const timeShort = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Something here will not fix itself: the page puts the rail first. */
export function outboxNeedsAPerson(data: OutboxData): boolean {
  return data.drops.length > 0 || (data.queued ?? []).some((r) => r.parked);
}

/**
 * Why a parked receipt was not sent, in words a porter can act on. The HTTP
 * status is kept on the entry; only the ones with a clear meaning are named,
 * and everything else says what is certain — the server refused it.
 */
function notSentReason(p: NonNullable<QueuedReceiptVM['parked']>): string {
  if (p.reason === 'unowned')
    return 'saved before the app recorded who took it, so it cannot be sent as anyone';
  switch (p.status) {
    case 403:
      return 'the server turned this account away for this house — check the house, and that the email is verified';
    case 404:
      return 'the server refused it: it could not find this order';
    case 409:
      return 'the server refused it: it clashes with what is already recorded';
    default:
      return 'the server refused it';
  }
}

function PinnedDrop({
  label,
  droppedAt,
  tenantUnknown,
  isNew,
  onDismiss,
}: {
  label: string;
  droppedAt: string;
  /** Inherited from a pre-scoping key — restaurant never recorded. */
  tenantUnknown?: boolean;
  isNew: boolean;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();

  // The pin travels in on `settle`, then lands on the house `stamp` — inv-09's
  // spec, verbatim. Only a pin arriving THIS session moves; a pin restored
  // from storage was already landed when you walked in.
  useEffect(() => {
    if (!isNew || reduced || !ref.current) return;
    const el = ref.current;
    const travel = animate(
      el,
      [
        { opacity: 0, transform: 'translateY(-8px) scale(0.96)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ],
      settle,
    );
    travel?.finished
      .then(() => {
        animate(el, [{ transform: 'scale(0.97)' }, { transform: 'scale(1)' }], stamp);
      })
      .catch(() => {});
  }, [isNew, reduced]);

  return (
    <div ref={ref} role="alert" className="rcv-note rcv-note--warn">
      <strong>{label}</strong>
      <p>
        This count never reached the server, so no stock was booked. The phone gave up on {fmtDate(droppedAt)}. Enter it
        again from the paper.
        {tenantUnknown && (
          <em>
            {' '}
            It was saved before drops recorded their restaurant, so it is shown without being claimed as this
            restaurant&apos;s.
          </em>
        )}
      </p>
      <div className="rcv-acts">
        <button
          type="button"
          className="rcv-btn"
          onClick={onDismiss}
          aria-label={`Handled. Dismiss the dropped receipt ${label}`}
        >
          Handled
        </button>
      </div>
    </div>
  );
}

/** Its row leaves or says why not, so the button only has to show that the receipt is out. */
function SendAgain({ label, onSend }: { label: string; onSend: () => unknown }) {
  const act = useAct(onSend);
  return (
    <button
      type="button"
      className="rcv-btn rcv-again"
      data-state={act.state}
      aria-busy={act.state === 'busy' || undefined}
      onClick={() => void act.go()}
      data-ux-key="receiving-next:outbox-send-again"
      aria-label={`Send ${label} again`}
    >
      <span className="rcv-again__mark">{act.state === 'idle' ? null : <ActGlyph state={act.state} />}</span>
      Send again
    </button>
  );
}

export interface RcOutboxRailProps {
  data: OutboxData;
  /** Only what a person must act on, for the top of the page. */
  brief?: boolean;
  /** Everything else, when a brief rail above already shows that. */
  rest?: boolean;
}

export function RcOutboxRail({ data, brief = false, rest = false }: RcOutboxRailProps) {
  const { queued, drops, lastFlush, online, dismissDrop, flushNow, resend, discard } = data;
  const prevDropIds = useRef<Set<string>>(new Set(drops.map((d) => d.id)));
  const newIds = new Set(drops.filter((d) => !prevDropIds.current.has(d.id)).map((d) => d.id));
  useEffect(() => {
    prevDropIds.current = new Set(drops.map((d) => d.id));
  }, [drops]);

  const pins = rest ? [] : drops;
  const rows = queued === null ? null : queued.filter((r) => (r.parked ? !rest : !brief));

  // Nothing held, nothing refused, and no sync that failed or could not run: one line that opens on the last sync and the button.
  const syncTrouble = lastFlush !== null && (!lastFlush.attempted || lastFlush.failed > 0);
  const idle = !brief && !rest && online && drops.length === 0 && queued?.length === 0 && !syncTrouble;
  const [open, setOpen] = useState(false);
  const body = useId();
  /** The line beside the button says what the pass did; the tick stands only for a pass that ran and left nothing. */
  const sync = async () => {
    const did = await flushNow();
    if (did === null) return false;
    if (!did.attempted || did.failed > 0 || did.parked) throw new Error('not synced');
  };
  return (
    <section aria-label={brief ? 'Counts that were not sent' : 'Door outbox'}>
      {idle ? (
        <button type="button" className="rcv-row rcv-idle" aria-expanded={open} aria-controls={body} onClick={() => setOpen((v) => !v)}>
          <span className="rcv-strong">On this device</span>
          <span className="rcv__cap">Nothing queued</span>
          <span className="rcv-row__turn" aria-hidden="true" />
        </button>
      ) : (
        <div className="rcv__top">
          <h2>{brief ? 'Not sent' : 'On this device'}</h2>
          <span className="rcv__cap">{online ? 'online' : 'offline — holding'}</span>
        </div>
      )}

      <div id={body} hidden={idle && !open}>
      <div className="rcv-trucks">
        {pins.map((d) => (
          <PinnedDrop
            key={d.id}
            label={d.label}
            droppedAt={d.droppedAt}
            tenantUnknown={d.tenantUnknown}
            isNew={newIds.has(d.id)}
            onDismiss={() => dismissDrop(d.id)}
          />
        ))}

        {rows === null ? (
          brief ? null : <p>The phone-side queue could not be read: unknown, not zero.</p>
        ) : rows.length === 0 ? (
          brief ? null : <p>{rest && queued?.length ? 'Nothing else waiting to send' : 'Nothing queued on this device'}</p>
        ) : (
          <ul className="rcv-list">
            {rows.map((r) => (
              <li
                key={r.id}
                className="rcv-item"
                style={{ padding: '12px 16px' }}
                data-ux-key={r.parked ? 'receiving-next:outbox-not-sent' : undefined}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 }}>
                  <strong>{r.label}</strong>
                  {r.parked ? (
                    // An attempt count would say it is still trying.
                    <span style={{ flex: 'none', fontWeight: 600, color: 'var(--alarm)' }}>
                      Not sent
                    </span>
                  ) : (
                    <span
                      className="rcv__cap"
                      style={{ flex: 'none' }}
                      title="Attempts so far. It keeps trying until the server takes it or refuses it for good"
                    >
                      {r.retryCount} {r.retryCount === 1 ? 'try' : 'tries'}
                    </span>
                  )}
                </div>
                <p className="rcv__cap" style={{ marginTop: 4 }}>
                  saved {r.queuedAt ? timeShort.format(new Date(r.queuedAt)) : EM}
                  {r.parked
                    ? ` · ${notSentReason(r.parked)}`
                    : r.lastError
                      ? ` · last error: ${r.lastError}`
                      : ''}
                </p>
                {r.parked && (
                  <div className="rcv-acts" style={{ marginTop: 12 }}>
                    {r.parked.reason === 'refused' && (
                      <SendAgain label={r.label} onSend={() => resend(r.id)} />
                    )}
                    <button
                      type="button"
                      className="rcv-btn rcv-btn--quiet"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Discard ${r.label}? The count is not on the server — it exists only on this phone. Keep the paperwork.`,
                          )
                        )
                          discard(r.id);
                      }}
                      data-ux-key="receiving-next:outbox-discard"
                      aria-label={`Discard ${r.label}`}
                    >
                      Discard
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {!brief && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginTop: 4 }}>
          {/* An offline flush returns 0 and 0 without trying: that is not a sync, so it never prints as one. */}
          <span className="rcv__cap">
            {lastFlush === null
              ? 'no sync attempted yet this visit'
              : lastFlush.attempted
                ? `last sync ${timeShort.format(new Date(lastFlush.at))} · sent ${lastFlush.sent} · failed ${lastFlush.failed}`
                : `holding since ${timeShort.format(new Date(lastFlush.at))} · no sync attempted — offline`}
          </span>
          <PressAct
            className="rcv-btn rcv-btn--flush"
            style={{ border: 0, flex: 'none' }}
            doneLabel="Synced"
            onAct={sync}
            data-ux-key="receiving-next:outbox-flush"
          >
            Sync now
          </PressAct>
        </div>
      )}
      </div>
    </section>
  );
}

export default RcOutboxRail;

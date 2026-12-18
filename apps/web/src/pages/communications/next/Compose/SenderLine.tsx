/**
 * The first line of the composer, and the one the founder's decision turns on:
 * WHICH ADDRESS this letter leaves from.
 *
 * The decision, 2026-09-03/04 (ADR 0118):
 *   · the house's OWN connected mailbox, or
 *   · a Mudavym subdomain address we provision — a PAID-tier option, and a
 *     house on the free plan sends from its own mailbox instead
 *   · never the mailbox shared with every other house on this deployment
 *
 * The price of the paid option is OD-23 and is deliberately absent: this row
 * says which tier the option belongs to and never what it costs.
 *
 * Four states, each real and each different:
 *   house_mailbox      — sends, plain button, an undo window
 *   mudavym_subdomain  — sends, held under the seal
 *   none               — sends nothing; the control is disabled with the reason
 *   unknown            — the read FAILED; that is not "no mailbox", and saying
 *                        so is the whole of ADR 0051 clause 3
 *
 * COMMS-W20 (walk-through 2026-10-01): with no mailbox this line is the same
 * "Before it can leave" checklist and mailbox chooser as a waiting letter and a
 * drafted reply (COMMS-W11c, W13, W16c). The gateway's paragraphs about the
 * shared mailbox, the sending domain and the Google permission are not shown:
 * they named an internal address, DNS records, a permission URL and routes.
 */

import { Ban, KeyRound, Mail, ShieldQuestion } from 'lucide-react';
import { useLetterSenderStanding, type ReplyFrom, type SenderIdentity } from './useComposeData';
import { Check, ConnectLink, Recheck } from '../LetterRequestsPanel';
import { EM, MONO, SANS, fmtWindowLength } from './compose-format';

const ICON = { size: 13, strokeWidth: 1.75 } as const;

/**
 * Where a reply leaves from, in the house's words (r111 mail-gap g1). Each
 * reason the house's own address stands instead is said, never left implied.
 */
export function replyFromWords(from: ReplyFrom): string {
  const house = from.address ?? "the house's address";
  switch (from.reason) {
    case 'their_letter':
      return `From ${from.address ?? 'that mailbox'} · where their letter came`;
    case 'same_person':
      return `From ${from.address ?? 'the sending mailbox'} of the person who reads where their letter came`;
    case 'unproven':
      return `From ${house} · the house's chosen sender, as nothing shows that mailbox is theirs`;
    case 'asked':
      return `From ${house} · as you asked`;
    case 'shared_mailbox':
      return `From ${house} · their letter came through the shared address`;
    case 'mailbox_gone':
      return `From ${house} · the mailbox their letter came to can no longer send`;
    case 'ambiguous':
      return `From ${house} · which mailbox their letter came to is not certain`;
    case 'unreadable':
      return `From ${house} · the mailboxes could not be read`;
  }
}

export interface SenderReply {
  /** The gateway's reason; null while it is read. */
  from: ReplyFrom | null;
  fromHouseChoice: boolean;
  onFromHouseChoice: (houseChoice: boolean) => void;
  busy: boolean;
}

export function SenderLine({
  sender,
  failed,
  error,
  reply,
}: {
  sender: SenderIdentity | null;
  failed: boolean;
  error: string | null;
  /** Present only on a reply to their letter (r111 mail-gap g1). */
  reply?: SenderReply;
}) {
  const mailbox = useLetterSenderStanding();
  // A failed fetch and an unanswered one are not the same thing, and neither is
  // "no sender". The banner names which one this is before anything else.
  const kind = failed ? 'unknown' : (sender?.kind ?? null);

  const Icon =
    kind === 'house_mailbox'
      ? Mail
      : kind === 'mudavym_subdomain'
        ? KeyRound
        : kind === 'unknown'
          ? ShieldQuestion
          : Ban;

  const address = failed ? null : (sender?.address ?? null);
  const words = failed
    ? `Which mailbox this house sends from could not be read (${error ?? 'unknown error'}). No letter may be queued until it can be.`
    : kind === null
      ? 'Reading which mailbox this house sends from…'
      : sender!.words;

  const tone =
    kind === 'house_mailbox' || kind === 'mudavym_subdomain'
      ? 'var(--seal-deep, #14515C)'
      : kind === 'unknown'
        ? 'var(--alarm-deep, #8C3322)'
        : 'var(--ink-2, #4F473C)';

  return (
    <div
      role="status"
      className="rounded-xl px-3 py-2.5"
      style={{
        fontFamily: SANS,
        border: '1px solid var(--paper-2, #EAE4D8)',
        background: 'var(--paper-1, #F3EFE6)',
      }}
    >
      <div className="flex items-baseline gap-2">
        <span style={{ color: tone, transform: 'translateY(2px)' }}>
          <Icon {...ICON} aria-hidden />
        </span>
        <span
          style={{
            fontFamily: MONO,
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--ink-4, #665D50)',
          }}
        >
          Leaves from
        </span>
        <span
          data-testid="sender-address"
          style={{
            fontFamily: MONO,
            fontSize: 12,
            fontWeight: 600,
            color: address ? 'var(--ink-1, #211C16)' : 'var(--ink-4, #665D50)',
          }}
        >
          {address ?? EM}
        </span>
      </div>
      {kind === 'none' ? (
        <div data-testid="sender-readiness" style={{ marginTop: 6 }}>
          <p style={{ margin: 0, fontSize: 11, fontWeight: 600, color: 'var(--ink-2, #4F473C)' }}>
            Before it can leave
          </p>
          <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gap: 4 }}>
            <Check ok={false}>
              This house has no mailbox to send from.
              <span style={{ display: 'block', marginTop: 6 }}>
                <ConnectLink />
              </span>
            </Check>
          </ul>
          <Recheck mailbox={mailbox} />
        </div>
      ) : (
        <p style={{ margin: '5px 0 0', fontSize: 11.5, lineHeight: 1.45, color: tone }}>{words}</p>
      )}

      {/* Only while the read runs, or once it named a reason: a reply whose letter
          is not one that came in (the house's own, or the Mudavym line) has no
          line, rather than one that reads forever (ADR 0051). */}
      {reply && !failed && (reply.from || reply.busy) && (
        // One line, always present on a reply, so the switch never moves the sheet.
        <div
          data-testid="sender-reply-from"
          className="flex flex-wrap items-center gap-x-2"
          style={{ marginTop: 5, minHeight: 44, fontSize: 11.5, lineHeight: 1.45, color: 'var(--ink-2, #4F473C)' }}
        >
          <span>{reply.from ? replyFromWords(reply.from) : 'Reading where their letter came…'}</span>
          {reply.from &&
            (reply.from.reason === 'their_letter' || reply.from.reason === 'same_person' || reply.from.reason === 'asked') && (
              <button
                type="button"
                className="mail-chip"
                disabled={reply.busy}
                onClick={() => reply.onFromHouseChoice(!reply.fromHouseChoice)}
                style={{
                  minHeight: 44,
                  padding: '0 4px',
                  background: 'none',
                  border: 0,
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: 'var(--seal-deep, #14515C)',
                  textDecoration: 'underline',
                  cursor: reply.busy ? 'default' : 'pointer',
                }}
              >
                {reply.fromHouseChoice ? 'Send from where their letter came' : "Send from the house's address instead"}
              </button>
            )}
        </div>
      )}

      {sender && sender.ceremony === 'undo' && (
        <p style={{ margin: '5px 0 0', fontSize: 11, color: 'var(--ink-4, #665D50)' }}>
          Send holds the letter for {fmtWindowLength(sender.undoMs)} before it leaves. Until then
          it can be pulled back, and the book shows it as queued, never as sent.
        </p>
      )}

    </div>
  );
}

export default SenderLine;

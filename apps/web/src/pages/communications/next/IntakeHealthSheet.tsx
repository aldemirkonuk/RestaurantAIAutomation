/**
 * The intake health sheet (proposal §2.5) — the one dense, technical surface
 * of the Mail tab. One row per way mail comes in: its status, its last read
 * and the last letter it stored; then which address letters leave from and
 * where vendors write back; then the house's Mudavym address with a copy act.
 * Every sentence is in the house's words: no "door", no "inbound domain", no
 * raw error (QA round 16, finding 3).
 *
 * Honesty rules:
 * - only the house mailbox keeps a record of its reads, so only it can be
 *   "reading" or "behind"; every other door is "cannot tell" until a durable
 *   cursor exists (proposal L3) — a stored letter is not proof a door is open;
 * - letters held before reaching the house come from the intake record when
 *   the gateway serves one; when it does not (route absent, staff), the line
 *   says "not recorded yet" (never 0), and a record that could not be read
 *   says so and is never "none";
 * - no address is ever invented: a Mudavym address that cannot exist yet is
 *   said in words with nothing to copy, and so is an unread sender (QA M13).
 */

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Sheet } from '@/components/mudavym';
import type { Detent } from '@/components/mudavym/Sheet';
import { EM, MONO, SANS } from './cm-format';
import { readFailure, writeFailureSentence } from './senders-format';
import { useCheckNow, useIntakeReadAgain, type CheckNowResult } from './useMailData';
import {
  houseMailboxStatus,
  heldAtDoorWords,
  lastStoredWords,
  pushCadence,
  senderLine,
  sharedMailboxDoor,
  unrecordedDoorStatus,
  type DoorStatus,
  type IntakeRead,
  type MailboxReader,
  type MailSummary,
  type SenderLineInput,
} from './mail-format';
import { PressAct } from '@/pages/receiving/next/PressAct';

const FULL: readonly Detent[] = ['full'];

const TONE: Record<DoorStatus['tone'], string> = {
  ink: 'var(--ink-2, #4F473C)',
  seal: 'var(--seal-deep, #14515C)',
  warn: 'var(--warn, #96601A)',
  alarm: 'var(--alarm, #A33A2B)',
};

const LABEL: CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--ink-4, #665D50)',
  margin: '0 0 8px',
};
const CELL: CSSProperties = { fontSize: 12, color: 'var(--ink-2, #4F473C)', overflowWrap: 'anywhere' };
const DT: CSSProperties = { fontSize: 12, color: 'var(--ink-4, #665D50)' };

function Door({
  name,
  status,
  lastRead,
  lastStored,
  testId,
}: {
  name: string;
  status: DoorStatus;
  lastRead: string;
  lastStored: string;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      data-state={status.state}
      className="grid gap-1 py-2"
      style={{ borderBottom: '1px solid var(--paper-2, #EAE4D8)' }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>{name}</span>
        <span data-testid={`${testId}-status`} style={{ ...CELL, color: TONE[status.tone], fontWeight: 600 }}>
          {status.words}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5" style={{ margin: 0 }}>
        <dt style={DT}>Last read</dt>
        <dd style={{ ...CELL, margin: 0 }}>{lastRead}</dd>
        <dt style={DT}>Last letter stored</dt>
        <dd style={{ ...CELL, margin: 0 }}>{lastStored}</dd>
      </dl>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-1">
      <h3 style={LABEL}>{title}</h3>
      {children}
    </section>
  );
}

export function IntakeHealthSheet({
  open,
  onClose,
  summary,
  summaryFailed,
  reader,
  readerFailed,
  sender,
  senderFailed,
  conversationWords,
  intake,
  now,
  canCheck = false,
}: {
  open: boolean;
  onClose: () => void;
  summary: MailSummary | null;
  summaryFailed: boolean;
  reader: MailboxReader | null;
  readerFailed: boolean;
  /** The sender read; null while it is read or when it failed (`senderFailed`). */
  sender: SenderLineInput | null;
  senderFailed: boolean;
  conversationWords: string | null;
  /** The intake record; `absent` while it is read or when the route is not served. */
  intake: IntakeRead;
  now: number;
  /** Owner or manager: may ask for a read now. The server refuses anyone else. */
  canCheck?: boolean;
}) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const house = houseMailboxStatus(reader, { readFailed: readerFailed, now });
  const unrecorded = unrecordedDoorStatus();
  const shared = sharedMailboxDoor(intake, now);
  const readAgain = useIntakeReadAgain();
  const checkNow = useCheckNow();
  const [checked, setChecked] = useState<string | null>(null);
  const runCheckNow = async () => {
    setChecked(null);
    let r: CheckNowResult;
    try {
      r = await checkNow.mutateAsync();
      setChecked(r.says);
    } catch (err) {
      const f = readFailure(err);
      // Inside the minute the server says when to try again; that is the answer.
      setChecked(f.status === 429 ? f.message : writeFailureSentence('Checking now', f));
      throw err;
    }
    // A 200 can still say nothing was read; only a read ticks.
    if (r.outcome === 'no_grant' || r.outcome === 'error') throw new Error('nothing was read');
    return r.outcome !== 'busy';
  };
  const reading = reader?.granted === true && reader.enabled;
  const cadence = pushCadence(reader?.push, now);
  const [offered, setOffered] = useState<string | null>(null);
  const waiting = intake.kind === 'known' ? (intake.data.intake?.waiting ?? 0) : 0;
  const runReadAgain = async () => {
    setOffered(null);
    try {
      const r = await readAgain.mutateAsync();
      setOffered(`Offered again: ${r.queued}.`);
    } catch (err) {
      setOffered(writeFailureSentence('Reading again', readFailure(err)));
      throw err;
    }
  };
  // A summary without its doors has not said when anything came: unread, not empty.
  const known = Boolean(summary?.doors);
  const lastRead =
    reader?.lastReadAt && reader.granted === true ? lastStoredWords(reader.lastReadAt, true, now) : EM;
  const address = summary?.address ?? null;

  const copyAddress = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      detents={FULL}
      label="How mail reaches the house"
      eyebrow="Mail"
      title="How mail reaches the house"
    >
      {/* The primitive's body has no inset of its own; 16px matches its header. */}
      <div className="grid gap-6" style={{ fontFamily: SANS, padding: '4px 16px 24px' }}>
        {(summaryFailed || summary !== null) && !known && (
          <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
            When the last letters came could not be read, so they show {EM}. That does not mean nothing arrived.
          </p>
        )}
        <Section title="Where mail comes in">
          <Door
            testId="door-house-mailbox"
            name="Your mailbox"
            status={house}
            lastRead={lastRead}
            lastStored={lastStoredWords(summary?.doors?.houseMailbox?.lastStoredAt, known, now)}
          />
          {reading && (
            <div className="flex flex-wrap items-center gap-2">
              {/* HOUSE_INBOX_INTERVAL_MINUTES on the gateway (house-inbox.service.ts); push: mail-r115-7. */}
              <span data-testid="read-cadence" style={{ ...CELL }}>
                {cadence.cadence}
              </span>
              {canCheck && (
                <PressAct
                  doneLabel=""
                  data-testid="check-now"
                  className="min-h-[32px] max-md:min-h-[44px]"
                  onAct={runCheckNow}
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                  padding: '4px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                    background: 'transparent',
                    color: 'var(--seal-deep, #14515C)',
                    cursor: 'pointer',
                  }}
                >
                  Check now
                </PressAct>
              )}
              {cadence.line && (
                <span data-testid="push-line" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', flexBasis: '100%' }}>
                  {cadence.line}
                </span>
              )}
              {checked && (
                <span role="status" data-testid="check-now-result" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
                  {checked}
                </span>
              )}
            </div>
          )}
          <Door
            testId="door-mudavym"
            name="Mudavym's mailbox and your Mudavym address"
            status={shared.status}
            lastRead={shared.lastRead}
            lastStored={lastStoredWords(summary?.doors?.mudavymMail?.lastStoredAt, known, now)}
          />
          <Door
            testId="door-whatsapp"
            name="WhatsApp"
            status={unrecorded}
            lastRead={`${EM} not recorded yet`}
            lastStored={lastStoredWords(summary?.doors?.whatsapp?.lastStoredAt, known, now)}
          />
          <p data-testid="held-at-door" style={{ ...CELL, margin: '8px 0 0' }}>
            Letters held before reaching the house: {heldAtDoorWords(intake, now)}
          </p>
          {intake.kind === 'known' && waiting > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <PressAct
                doneLabel=""
                className="min-h-[32px] max-md:min-h-[44px]"
                data-testid="read-again"
                onAct={runReadAgain}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  padding: '4px 12px',
                  borderRadius: 6,
                  border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                  background: 'transparent',
                  color: 'var(--seal-deep, #14515C)',
                  cursor: 'pointer',
                }}
              >
                Read again
              </PressAct>
              {offered && (
                <span role="status" data-testid="read-again-result" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
                  {offered}
                </span>
              )}
            </div>
          )}
        </Section>

        <Section title="Which address letters leave from">
          <p style={{ ...CELL, margin: 0 }} data-testid="sender-address">
            {senderLine(sender, { failed: senderFailed })}
          </p>
          {conversationWords && (
            <p style={{ ...CELL, margin: '4px 0 0' }} data-testid="conversation-words">
              {conversationWords}
            </p>
          )}
        </Section>

        <Section title="Your Mudavym address">
          {!address ? (
            <p style={{ ...CELL, margin: 0 }} data-testid="mudavym-address">
              {summaryFailed || summary !== null ? `${EM} The house's Mudavym address could not be read.` : `${EM} Reading…`}
            </p>
          ) : !address.configured ? (
            <p style={{ ...CELL, margin: 0 }} data-testid="mudavym-address">
              No Mudavym address yet: Mudavym cannot receive mail for houses yet, so there is no address to give vendors.
            </p>
          ) : !address.address ? (
            <p style={{ ...CELL, margin: 0 }} data-testid="mudavym-address">
              No Mudavym address has been made for this house yet.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2" data-testid="mudavym-address">
              <code style={{ fontFamily: MONO, fontSize: 12, color: 'var(--ink-1, #211C16)', overflowWrap: 'anywhere' }}>
                {address.address}
              </code>
              <button
                type="button"
                className="min-h-[32px] max-md:min-h-[44px]"
                onClick={() => void copyAddress(address.address as string)}
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  padding: '4px 12px',
                  borderRadius: 6,
                  border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                  background: 'transparent',
                  color: 'var(--seal-deep, #14515C)',
                  cursor: 'pointer',
                }}
              >
                Copy
              </button>
              {copy !== 'idle' && (
                <span role="status" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
                  {copy === 'copied' ? 'Copied.' : 'It could not be copied; select it and copy it by hand.'}
                </span>
              )}
              <p style={{ ...CELL, flexBasis: '100%', margin: 0 }}>
                A vendor who writes to this address reaches this house.
              </p>
            </div>
          )}
        </Section>
      </div>
    </Sheet>
  );
}

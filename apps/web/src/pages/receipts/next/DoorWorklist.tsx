/**
 * Counted at the door, no paperwork yet (r110 g2): who sent it, which order, how
 * much came in and how late its paper is. One line of one height in every state,
 * closed on every load, so the answer landing never moves the page (r112). Only a
 * failed read says "unknown".
 *
 * A row with no paper offers "Attach a paper" to everyone (ADR 0126) and "Ask for
 * the invoice" to those who write to vendors. Asking DRAFTS a letter that waits in
 * Communications; nothing here sends one. A row whose papers could not be read
 * offers no ask, since the house may already hold the paper.
 */
import { useRef, useState } from 'react';
import { receivingApi, type UnverifiedDelivery } from '../../../services/api/receiving';
import { SCAN_ACCEPT, fitPaperPhoto, resolveMimeType } from '@/lib/uploadAccept';
import { BookRow } from '../../../components/documents/BookRow';

export const DOOR_ROWS_SHOWN = 3;

export function ageWords(d: Pick<UnverifiedDelivery, 'severity' | 'ageHours'>): string {
  if (d.severity === 'overdue') return 'overdue';
  if (d.severity === 'fresh') return 'today';
  const n = Math.max(1, Math.floor(d.ageHours / 24));
  return `${n} day${n === 1 ? '' : 's'} late`;
}

export function vendorWords(d: Pick<UnverifiedDelivery, 'providerId' | 'providerName'>): string {
  if (d.providerName) return d.providerName;
  return d.providerId ? 'a vendor that could not be read' : 'no vendor on the order';
}

export function doorRowText(d: UnverifiedDelivery): string {
  const base = `${d.orderNumber ?? 'an order with no number'} · ${d.countedQtyBottles} counted · ${ageWords(d)}`;
  if (!d.papers) return base;
  return `${base} · ${d.papers === 1 ? 'a paper is' : `${d.papers} papers are`} in, not checked yet`;
}
function errorWords(e: unknown): string {
  const any = e as { response?: { data?: { message?: unknown } }; message?: string };
  const m = any?.response?.data?.message;
  return typeof m === 'string' ? m : (any?.message ?? 'no reason given');
}

function DoorRowActions({ d, canWrite, onChanged }: { d: UnverifiedDelivery; canWrite: boolean; onChanged?: () => void }) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState<'attach' | 'ask' | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (d.papers !== 0 && d.papers !== null && d.papers !== undefined) return null;

  async function attach(file: File) {
    setBusy('attach');
    try {
      const paper = await fitPaperPhoto(file);
      const res = await receivingApi.uploadDocument({
        contentBase64: paper.base64,
        filename: paper.filename,
        mimeType: paper.mimeType ?? resolveMimeType(file),
        orderId: d.orderId,
        source: 'upload',
      });
      setSaid(
        res.duplicate
          ? 'This paper was already in the house, so it was not filed again or attached to this order. Find it in the queue below.'
          : 'Attached to this order. It waits in the queue below to be checked.',
      );
      onChanged?.();
    } catch (e) {
      setSaid(`Not attached: ${errorWords(e)}`);
    } finally {
      setBusy(null);
    }
  }
  async function ask() {
    setBusy('ask');
    try {
      setSaid((await receivingApi.askForInvoice(d.orderId)).says);
    } catch (e) {
      setSaid(`Nothing was drafted: ${errorWords(e)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 16px', alignItems: 'center' }}>
      <input
        ref={fileRef}
        type="file"
        accept={SCAN_ACCEPT}
        hidden
        data-testid={`door-attach-input-${d.orderId}`}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void attach(f);
        }}
      />
      <button className="bk-link" type="button" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
        {busy === 'attach' ? 'Attaching…' : 'Attach a paper'}
      </button>
      {canWrite && d.papers === 0 && (
        <button className="bk-link" type="button" disabled={busy !== null} onClick={() => void ask()}>
          {busy === 'ask' ? 'Drafting…' : 'Ask for the invoice'}
        </button>
      )}
      {said && (
        <span role="status" style={{ flexBasis: '100%' }}>
          {said}
        </span>
      )}
    </div>
  );
}

/** The one line's words, from the list or its absence. */
export function doorLineWords(items: UnverifiedDelivery[] | null, failed: boolean): string {
  if (items === null) return failed ? 'Unknown, the list did not answer' : 'Reading…';
  if (items.length === 0) return 'Every count has its paper';
  const oldest = items.reduce((a, b) => (b.ageHours > a.ageHours ? b : a));
  return `${items.length} with no paper · oldest ${ageWords(oldest)}`;
}

export function DoorWorklist({
  items,
  failed,
  noRestaurant,
  canWrite = false,
  onChanged,
}: {
  items: UnverifiedDelivery[] | null;
  failed: boolean;
  noRestaurant: boolean;
  /** Owner or manager in this house: may draft a letter to a vendor. */
  canWrite?: boolean;
  /** Re-reads the door's list and the queue after a paper is attached. */
  onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (noRestaurant) return null;
  const rows = items && items.length > 0 ? items : null;
  const shown = rows ? rows.slice(0, DOOR_ROWS_SHOWN) : [];
  const more = rows ? rows.length - shown.length : 0;
  return (
    <section aria-label="Counted at the door" data-testid="door-strip">
      <BookRow
        name="At the door"
        sub={doorLineWords(items, failed)}
        open={open}
        onToggle={rows ? () => setOpen((o) => !o) : undefined}
      >
        <ul className="rc-figures">
          {shown.map((d) => (
            <li key={d.orderId} data-testid="door-row" style={{ display: 'block' }}>
              <strong style={{ display: 'block', fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>{vendorWords(d)}</strong>
              <span>{doorRowText(d)}</span>
              <DoorRowActions d={d} canWrite={canWrite} onChanged={onChanged} />
            </li>
          ))}
        </ul>
        {more > 0 && <p>and {more} more</p>}
      </BookRow>
    </section>
  );
}

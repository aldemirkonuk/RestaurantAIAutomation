/**
 * COUNTED AT THE DOOR, NO PAPERWORK YET — a worklist, not a ticker (r110
 * invoices-g2). Each row names who sent it, which order, how much came in and
 * how late its paper is, in words: "Acme Wines · PO-9 · 24 counted · 2 days late".
 *
 * While the list is still being read nothing is drawn, but the strip's last
 * measured height stays reserved so the queue below does not jump when it
 * lands. Only a failed read says "unknown". Rows are text swaps; there is no
 * animation, so reduced motion is the same page.
 *
 * ACTIONS (r111 g2). A row with no paper offers "Attach a paper" to everyone
 * (the door is open to every role, ADR 0126) and "Ask for the invoice" to the
 * roles that write to vendors (owner, manager). Asking DRAFTS a letter that
 * waits in Communications; nothing here sends one. A row whose papers could
 * not be read offers no ask, since the house may already hold the paper.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { receivingApi, type UnverifiedDelivery } from '../../../services/api/receiving';
import { SCAN_ACCEPT, resolveMimeType } from '@/lib/uploadAccept';

export const DOOR_ROW_PX = 44;
export const DOOR_ROWS_SHOWN = 3;
const HEIGHT_KEY = 'receipts.doorWorklist.height';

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
  const base = `${vendorWords(d)} · ${d.orderNumber ?? 'an order with no number'} · ${d.countedQtyBottles} counted · ${ageWords(d)}`;
  if (!d.papers) return base;
  return `${base} · ${d.papers === 1 ? 'a paper is' : `${d.papers} papers are`} in, not checked yet`;
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const r = String(reader.result);
      resolve(r.slice(r.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
function errorWords(e: unknown): string {
  const any = e as { response?: { data?: { message?: unknown } }; message?: string };
  const m = any?.response?.data?.message;
  return typeof m === 'string' ? m : (any?.message ?? 'no reason given');
}

const ACTION_STYLE = {
  minHeight: 44,
  fontSize: 12,
  fontWeight: 600,
  padding: '0 12px',
  borderRadius: 8,
  border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
  background: 'transparent',
  color: 'var(--seal-deep, #14515C)',
  cursor: 'pointer',
} as const;

function DoorRowActions({ d, canWrite, onChanged }: { d: UnverifiedDelivery; canWrite: boolean; onChanged?: () => void }) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState<'attach' | 'ask' | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (d.papers !== 0 && d.papers !== null && d.papers !== undefined) return null;

  async function attach(file: File) {
    setBusy('attach');
    try {
      const res = await receivingApi.uploadDocument({
        contentBase64: await toBase64(file),
        filename: file.name,
        mimeType: resolveMimeType(file),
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
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', paddingBottom: 8 }}>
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
      <button type="button" style={ACTION_STYLE} disabled={busy !== null} onClick={() => fileRef.current?.click()}>
        {busy === 'attach' ? 'Attaching…' : 'Attach a paper'}
      </button>
      {canWrite && d.papers === 0 && (
        <button type="button" style={ACTION_STYLE} disabled={busy !== null} onClick={() => void ask()}>
          {busy === 'ask' ? 'Drafting…' : 'Ask for the invoice'}
        </button>
      )}
      {said && (
        <span role="status" style={{ fontSize: 12, color: 'var(--ink-3, #7C7365)', flexBasis: '100%' }}>
          {said}
        </span>
      )}
    </div>
  );
}

function readHeight(): number {
  try {
    const v = Number(window.localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}
function writeHeight(h: number) {
  try {
    window.localStorage.setItem(HEIGHT_KEY, String(h));
  } catch {
    /* a blocked store only costs the reservation */
  }
}

export function DoorWorklist({
  items,
  failed,
  noRestaurant,
  canWrite = false,
  onChanged,
  sans,
  mono,
}: {
  items: UnverifiedDelivery[] | null;
  failed: boolean;
  noRestaurant: boolean;
  /** Owner or manager in this house: may draft a letter to a vendor. */
  canWrite?: boolean;
  /** Re-reads the door's list and the queue after a paper is attached. */
  onChanged?: () => void;
  sans: string;
  mono: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (items === null) return;
    // an empty list measures 0: the next visit reserves nothing
    writeHeight(ref.current ? ref.current.offsetHeight : 0);
  }, [items]);

  if (noRestaurant) return null;
  if (items === null) {
    if (failed)
      return (
        <p className="mb-4" style={{ fontFamily: sans, fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
          Deliveries counted at the door: unknown — that list has not answered, so this page is not
          claiming the door is caught up.
        </p>
      );
    const h = readHeight();
    return h > 0 ? <div aria-hidden="true" data-testid="door-reserve" style={{ height: h }} /> : null;
  }
  if (items.length === 0) return null;
  const shown = items.slice(0, DOOR_ROWS_SHOWN);
  const more = items.length - shown.length;
  return (
    <div
      ref={ref}
      className="mb-4 rounded-xl px-4 py-3"
      style={{ fontFamily: sans, border: '1px dashed var(--ink-3, #7C7365)', background: 'var(--paper-1, #F3EFE6)' }}
    >
      <span style={{ fontFamily: mono, fontSize: 9.5, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-4, #665D50)' }}>
        Counted at the door, no paperwork yet
      </span>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {shown.map((d) => (
          <li key={d.orderId}>
            <div
              style={{ minHeight: DOOR_ROW_PX, display: 'flex', alignItems: 'center', fontSize: 12, color: 'var(--ink-2, #4F473C)', overflowWrap: 'anywhere' }}
            >
              {/* "btl" was a wine word; the count is of whatever came in (W38). */}
              {doorRowText(d)}
            </div>
            <DoorRowActions d={d} canWrite={canWrite} onChanged={onChanged} />
          </li>
        ))}
      </ul>
      {more > 0 && (
        <div style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>and {more} more</div>
      )}
    </div>
  );
}

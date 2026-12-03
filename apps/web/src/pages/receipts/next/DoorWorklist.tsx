/**
 * COUNTED AT THE DOOR, NO PAPERWORK YET — a worklist, not a ticker (r110
 * invoices-g2). Each row names who sent it, which order, how much came in and
 * how late its paper is, in words: "Acme Wines · PO-9 · 24 counted · 2 days late".
 *
 * ONE 44 PX LINE, ALWAYS (r112 invoices-r112-5, walk F9). The strip is a
 * single line of fixed height in every state: reading, unknown, every count
 * has its paper, or "N with no paper · oldest ... · Show". The rows open
 * under it only when the reader presses Show, so the list landing never moves
 * the queue below it (a first visit measured one 354 px shift, CLS 0.12 at
 * 1440), and the shift Show makes is the reader's own input. Nothing animates:
 * the line's words swap and the rows appear, so reduced motion is the same page.
 * Only a failed read says "unknown".
 *
 * ACTIONS (r111 g2). A row with no paper offers "Attach a paper" to everyone
 * (the door is open to every role, ADR 0126) and "Ask for the invoice" to the
 * roles that write to vendors (owner, manager). Asking DRAFTS a letter that
 * waits in Communications; nothing here sends one. A row whose papers could
 * not be read offers no ask, since the house may already hold the paper.
 */
import { useId, useRef, useState } from 'react';
import { useReducedMotion } from '../../../lib/mudavym/motion';
import { receivingApi, type UnverifiedDelivery } from '../../../services/api/receiving';
import { SCAN_ACCEPT, resolveMimeType } from '@/lib/uploadAccept';

export const DOOR_ROW_PX = 44;
export const DOOR_ROWS_SHOWN = 3;
export const DOOR_OPEN_KEY = 'receipts.doorWorklist.open';
export const DOOR_ENTER_MS = 180;
export const DOOR_STAGGER_MS = 30;
const DOOR_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** The reader's own choice, remembered per viewer; a blocked store only costs the memory. */
function readOpen(): boolean {
  try {
    return window.localStorage.getItem(DOOR_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}
function writeOpen(open: boolean) {
  try {
    window.localStorage.setItem(DOOR_OPEN_KEY, open ? '1' : '0');
  } catch {
    /* ignored */
  }
}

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

/** The one line's words, from the list or its absence. */
export function doorLineWords(items: UnverifiedDelivery[] | null, failed: boolean): string {
  if (items === null) return failed ? 'At the door: unknown, the list did not answer' : 'At the door: reading…';
  if (items.length === 0) return 'At the door: every count has its paper';
  const oldest = items.reduce((a, b) => (b.ageHours > a.ageHours ? b : a));
  return `At the door: ${items.length} with no paper · oldest ${ageWords(oldest)}`;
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
  const [open, setOpen] = useState(readOpen);
  const reduced = useReducedMotion();
  const listId = useId();
  if (noRestaurant) return null;
  const words = doorLineWords(items, failed);
  const rows = items && items.length > 0 ? items : null;
  const shown = rows ? rows.slice(0, DOOR_ROWS_SHOWN) : [];
  const more = rows ? rows.length - shown.length : 0;
  return (
    <div
      data-testid="door-strip"
      className="mb-4 rounded-xl px-4"
      style={{ fontFamily: sans, border: '1px dashed var(--ink-3, #7C7365)', background: 'var(--paper-1, #F3EFE6)' }}
    >
      <div data-testid="door-line" style={{ height: DOOR_ROW_PX, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          title={words}
          style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--ink-2, #4F473C)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {words}
        </span>
        {rows && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => {
              writeOpen(!open);
              setOpen(!open);
            }}
            style={{ minHeight: DOOR_ROW_PX, minWidth: DOOR_ROW_PX, border: 'none', background: 'transparent', padding: '0 4px', fontFamily: mono, fontSize: 11, fontWeight: 600, color: 'var(--seal-deep, #14515C)', cursor: 'pointer' }}
          >
            {open ? 'Hide' : 'Show'}
            <svg
              aria-hidden="true"
              width="10"
              height="10"
              viewBox="0 0 10 10"
              data-testid="door-chevron"
              style={{
                marginLeft: 6,
                transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: reduced ? 'none' : `transform ${DOOR_ENTER_MS}ms ${DOOR_EASE}`,
              }}
            >
              <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        )}
      </div>
      {rows && open && (
        <div id={listId} style={{ paddingBottom: 8 }}>
          <style>{`@keyframes door-row-in { from { transform: translateY(-4px); opacity: 0 } to { transform: none; opacity: 1 } }`}</style>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {shown.map((d, i) => (
              <li
                key={d.orderId}
                data-testid="door-row"
                style={
                  reduced
                    ? undefined
                    : { animation: `door-row-in ${DOOR_ENTER_MS}ms ${DOOR_EASE} ${i * DOOR_STAGGER_MS}ms both` }
                }
              >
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
          {more > 0 && <div style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>and {more} more</div>}
        </div>
      )}
    </div>
  );
}

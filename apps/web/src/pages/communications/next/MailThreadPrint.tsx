/**
 * Print a thread (r114 mail-r113-8; Gmail's "Print all"). A print leaves the
 * house, so the house's notes are left out and the page says so. Every letter
 * held is printed unfolded: From, To and Cc apart when the gateway told them
 * apart, the time on the house's clock with the zone named, how it came, its
 * file names and its whole words, quoted history included. A letter whose
 * words were deleted prints the retention sentence under "Its words were
 * deleted". Earlier pages are read first, up to the newest 200 letters, and
 * the page says when more were left out. If an earlier page cannot be read,
 * nothing is printed and the act says why: a print that silently misses
 * letters would pass for the whole thread.
 *
 * The print root is mounted on body only while the print is open (until
 * `afterprint`) and is hidden on screen. No motion: nothing on screen moves.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InfiniteData } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import { useHouse, type useMailThread } from './useMailData';
import { letterLook, type MailMessage, type MailThreadPage } from './mail-format';
import { PressAct } from '@/pages/receiving/next/PressAct';

export const PRINT_CAP = 200;
export const NOTES_LEFT_OUT = 'House notes are not printed: they stay in the house.';

const PRINT_CSS = `
@media screen { .mail-print-root { display: none; } }
@media print {
  body > *:not(.mail-print-root) { display: none !important; }
  .mail-print-root { display: block; color: #000; background: #fff; font: 11pt/1.45 Georgia, serif; }
  .mail-print-root article { break-inside: avoid-page; border-top: 1px solid #999; padding-top: 8pt; margin-top: 10pt; }
  .mail-print-root pre { white-space: pre-wrap; font: inherit; margin: 6pt 0 0; }
}`;

/** A time on the house's clock with the year and the zone's short name; the device's clock is said as such. */
export function printTime(iso: string | null | undefined, zone: string | null): string {
  if (!iso) return 'not recorded';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return 'not recorded';
  const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
  if (zone) {
    try {
      return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: zone }).format(d);
    } catch {
      // An invalid zone is a missing one.
    }
  }
  return `${new Intl.DateTimeFormat('en-US', opts).format(d)}, on this device's clock`;
}

/** The address lines of one letter. To and Cc apart only when the gateway told them apart. */
export function printAddressLines(m: MailMessage, houseName: string): Array<[string, string]> {
  const lines: Array<[string, string]> = [];
  const from = (m.fromAddress ?? '').trim();
  lines.push(['From', from || (m.direction === 'outbound' ? houseName : 'not recorded')]);
  const all = (m.toAddresses ?? []).map((a) => a.trim()).filter(Boolean);
  const cc = m.ccAddresses;
  if (Array.isArray(cc)) {
    const copied = new Set(cc.map((a) => a.toLowerCase()));
    const to = all.filter((a) => !copied.has(a.toLowerCase()));
    if (to.length) lines.push(['To', to.join(', ')]);
    if (cc.length) lines.push(['Cc', cc.join(', ')]);
  } else if (all.length) {
    lines.push(['To and Cc', all.join(', ')]);
  }
  return lines;
}

function PrintRoot({
  title,
  person,
  houseName,
  zone,
  letters,
  capped,
}: {
  title: string;
  person: string;
  houseName: string;
  zone: string | null;
  letters: MailMessage[];
  capped: boolean;
}) {
  return createPortal(
    <div className="mail-print-root" data-testid="mail-print-root">
      <style>{PRINT_CSS}</style>
      <h1 style={{ fontSize: '16pt', margin: 0 }}>{title}</h1>
      <p style={{ margin: '4pt 0 0' }}>
        {houseName} · with {person}
      </p>
      <p style={{ margin: '2pt 0 0' }}>
        Printed {printTime(new Date().toISOString(), zone)}
        {zone ? ` (${zone})` : ": the house's time zone is not set"}
      </p>
      {capped && <p style={{ margin: '2pt 0 0' }}>The {PRINT_CAP} newest letters are printed; earlier letters are not.</p>}
      <p style={{ margin: '2pt 0 0' }}>{NOTES_LEFT_OUT}</p>
      {letters.map((m) => {
        const look = letterLook(m);
        const files = (m.attachments ?? []).map((f) => (f.removedAt ? `${f.filename} (file removed)` : f.filename));
        return (
          <article key={m.id} data-testid="print-letter">
            {printAddressLines(m, houseName).map(([k, v]) => (
              <div key={k}>
                <b>{k}:</b> {v}
              </div>
            ))}
            <div>
              <b>Date:</b> {printTime(m.receivedAt ?? m.sentAt ?? m.createdAt, zone)}
            </div>
            <div>
              <b>How:</b> {look.chip ? `${look.chip} · ${look.line}` : look.line}
            </div>
            {files.length > 0 && (
              <div>
                <b>Files:</b> {files.join(', ')}
              </div>
            )}
            {m.rawDeletedAt ? (
              <>
                <p style={{ margin: '6pt 0 0', fontWeight: 700 }}>Its words were deleted</p>
                <pre>{m.text}</pre>
              </>
            ) : (
              <pre>{m.text.trim() ? m.text : 'No text was recorded for this letter.'}</pre>
            )}
          </article>
        );
      })}
    </div>,
    document.body,
  );
}

type ThreadQuery = ReturnType<typeof useMailThread>;

const lettersOf = (data: InfiniteData<MailThreadPage> | undefined) =>
  (data?.pages ?? [])
    .slice()
    .reverse()
    .flatMap((p) => p.messages);

/** The "Print" act on a thread, and the print root while the print is open. */
export function PrintThreadAct({ q, title, person, zone }: { q: ThreadQuery; title: string; person: string; zone: string | null }) {
  const houseId = useHouse();
  const { availableRestaurants } = useAuth();
  const houseName = (availableRestaurants ?? []).find((r) => r.id === houseId)?.name?.trim() || 'This house';
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [print, setPrint] = useState<{ letters: MailMessage[]; capped: boolean } | null>(null);

  useEffect(() => {
    if (!print) return;
    const done = () => setPrint(null);
    window.addEventListener('afterprint', done);
    window.print();
    return () => window.removeEventListener('afterprint', done);
  }, [print]);

  const start = async () => {
    if (busy || print) return false;
    setBusy(true);
    setFailed(null);
    try {
      let data = q.data;
      let more = q.hasNextPage;
      // Read earlier pages until the thread's first letter or the cap; each page answers once.
      while (more && lettersOf(data).length < PRINT_CAP) {
        const r = await q.fetchNextPage();
        if (r.isError || r.isFetchNextPageError) throw r.error ?? new Error('read failed');
        data = r.data;
        more = r.hasNextPage;
      }
      const all = lettersOf(data);
      const capped = all.length > PRINT_CAP || (more && all.length >= PRINT_CAP);
      setPrint({ letters: all.slice(-PRINT_CAP), capped });
    } catch {
      setFailed('The earlier letters could not be read, so nothing was printed. Try again.');
      return Promise.reject(new Error('unread'));
    } finally {
      setBusy(false);
    }
    return true;
  };

  return (
    <>
      <PressAct
        doneLabel=""
        onAct={start}
        className="mail-act max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px]"
        style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
      >
        Print
      </PressAct>
      {failed && (
        <span role="alert" style={{ fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
          {failed}
        </span>
      )}
      {print && <PrintRoot title={title} person={person} houseName={houseName} zone={zone} letters={print.letters} capped={print.capped} />}
    </>
  );
}

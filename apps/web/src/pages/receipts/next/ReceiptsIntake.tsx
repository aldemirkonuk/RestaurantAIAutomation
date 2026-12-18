/**
 * THE DESK'S OWN DOOR FOR PAPER (proposal-receipt rows 3.1, 1.2 and 3.3).
 *
 * /receipts read papers but could not take one: a manager holding a PDF, a
 * photo or an e-invoice file had to go through the receiving screen of one
 * delivery. This strip takes a file here, files it, and says what became of
 * EACH one in the gateway's own words: filed, already on file (and which
 * paper), stored unread with the reason, or a link it refused to make.
 *
 * Beside it, the files that arrived by email, each with its outcome, so a
 * paper the sweep did not file is named with its reason instead of simply
 * being absent from the queue (ADR 0051: absence is not health).
 *
 * The session's call (2026-11-07 /goal): one file per request, in order,
 * rather than all at once. A burst of ten 10 MB uploads is the one way this
 * strip could hurt the gateway, and order keeps each outcome next to its file.
 *
 * Files dropped or chosen WHILE a batch is filing join the end of the same
 * queue and are listed at once as waiting (batch review on PR 1044: they
 * were discarded with no word). Rejected: refusing the drop with a "try
 * again" line — the person would have to find the same files a second time.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  documentsApi,
  type DeskUploadReply,
  type EmailArrival,
} from '../../../services/api/documents';
import {
  MAX_UPLOAD_BYTES,
  SCAN_ACCEPT,
  fitPaperPhoto,
  fitPaperPage,
  fittedWords,
  formatBytes,
  isImageFile,
  isScannable,
  resetFileInput,
  resolveMimeType,
  validateSelection,
} from '../../../lib/uploadAccept';
import { useReducedMotion } from '../../../lib/mudavym/motion';
import { MONO, SANS, failureReason, fmtDate } from './rc2-format';

/** The gateway composes 2 to 10 photos into one paper (compose-pages.ts MIN_PAGES, MAX_PAGES). */
const PAGES_MIN = 2;
const PAGES_MAX = 10;
/** Under main.ts's 15 mb body limit: the whole request's base64, all pages together. */
const PAGES_MAX_CHARS = 14_000_000;
const HOUSE_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** One queue entry: a file, or the photos of one paper. */
type QItem = { key: number; file?: File; pages?: File[] };
const itemName = (i: QItem) =>
  i.pages ? `${i.pages.length} pages of one paper (${i.pages[0].name}, …)` : (i.file as File).name;

/** The desk takes the e-invoice file too: its XML, or the zip it came in. */
export const DESK_ACCEPT = `${SCAN_ACCEPT},.xml,application/xml,text/xml,.zip,application/zip`;

const EINVOICE_EXT_RE = /\.(xml|zip)$/i;

export function isDeskFile(file: File): boolean {
  return isScannable(file) || EINVOICE_EXT_RE.test(file.name) || /xml|zip/.test(file.type);
}

function mimeFor(file: File): string {
  if (file.type) return file.type;
  if (/\.xml$/i.test(file.name)) return 'application/xml';
  if (/\.zip$/i.test(file.name)) return 'application/zip';
  return resolveMimeType(file);
}

export type FileOutcome =
  | { name: string; kind: 'waiting' }
  /** sent: 0..1 of the bytes up; 1 means the gateway is reading the paper. */
  | { name: string; kind: 'sending'; sent?: number }
  | { name: string; kind: 'offline' }
  | { name: string; kind: 'lost' }
  | { name: string; kind: 'filed'; documentId: string; note: string | null; linkRefused: string[] }
  | { name: string; kind: 'on_file'; documentId: string | null; reason: string; linkRefused: string[] }
  | { name: string; kind: 'refused'; reason: string };

/** The gateway's reply, in the desk's words. Exported for the test. */
export function outcomeOf(name: string, r: DeskUploadReply): FileOutcome {
  const linkRefused = r.linkRefused ?? [];
  if (r.duplicate)
    return {
      name,
      kind: 'on_file',
      documentId: r.duplicateOf?.documentId ?? r.documentId,
      reason: r.duplicateOf?.reason ?? 'The same file is already on file, so it was not filed again.',
      linkRefused,
    };
  if (!r.documentId)
    return { name, kind: 'refused', reason: 'The gateway answered without a paper and without a reason.' };
  const e = r.document?.einvoice;
  const note = e
    ? `Read from the ${e.kind} file as written${e.signed ? '; its signature is present but was not checked' : '; it carries no signature'}.`
    : null;
  return { name, kind: 'filed', documentId: r.documentId, note, linkRefused };
}

const ARRIVAL_WORDS: Record<EmailArrival['state'], string> = {
  pending: 'waiting to be read',
  ingested: 'filed',
  duplicate: 'already on file',
  failed: 'not filed',
  not_a_document: 'not a paper',
  backlog: 'older than the sweep reads',
};

const line = { fontFamily: SANS, fontSize: 12, color: 'var(--ink-2, #4F473C)' } as const;
const quiet = { fontFamily: SANS, fontSize: 11.5, color: 'var(--ink-4, #665D50)' } as const;

export function ReceiptsIntake(props: {
  rid: string | null;
  onOpen: (documentId: string) => void;
}) {
  const { rid, onOpen } = props;
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  // Each listed file carries a key, so an outcome lands on ITS row however
  // many files joined the queue after it.
  const [outcomes, setOutcomes] = useState<Array<FileOutcome & { key: number }>>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  // Words for a photo that was fitted before it went (a text swap, no motion).
  const [fitNote, setFitNote] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const queue = useRef<QItem[]>([]);
  const draining = useRef(false);
  const nextKey = useRef(0);
  // Files are held in memory only (invoice images on a shared tablet are a
  // consent question); a row that lost its answer keeps its File here.
  const kept = useRef(new Map<number, QItem>());
  const [over, setOver] = useState(false);
  // Several photos chosen together, held until the person says whether they are one paper.
  const [staged, setStaged] = useState<File[] | null>(null);
  const [asOne, setAsOne] = useState(false);
  const reduced = useReducedMotion();
  const thumbs = useMemo(
    () =>
      staged && asOne && typeof URL.createObjectURL === 'function'
        ? staged.map((f) => URL.createObjectURL(f))
        : [],
    [staged, asOne],
  );
  useEffect(
    () => () => {
      if (typeof URL.revokeObjectURL === 'function') thumbs.forEach((u) => URL.revokeObjectURL(u));
    },
    [thumbs],
  );
  const [showArrivals, setShowArrivals] = useState(false);

  const arrivalsQ = useQuery({
    queryKey: ['receipts-next', 'arrivals', rid],
    queryFn: () => documentsApi.arrivals(30),
    enabled: rid !== null && showArrivals,
  });

  const drain = useCallback(async () => {
    if (draining.current) return;
    const settle = (key: number, out: FileOutcome) =>
      setOutcomes((prev) => prev.map((o) => (o.key === key ? { ...out, key } : o)));
    draining.current = true;
    setBusy(true);
    try {
      for (let next = queue.current.shift(); next; next = queue.current.shift()) {
        const { key } = next;
        const name = itemName(next);
        if (!navigator.onLine) {
          // No signal: the queue waits instead of failing; 'online' resumes it.
          const held = [next, ...queue.current];
          for (const h of held) settle(h.key, { name: itemName(h), kind: 'offline' });
          queue.current = held;
          break;
        }
        settle(key, { name, kind: 'sending' });
        let out: FileOutcome;
        try {
          const onSent = (sent: number) => settle(key, { name, kind: 'sending', sent });
          if (next.pages) {
            // ONE request for the whole paper, in the chosen order.
            const pages: string[] = [];
            for (const page of next.pages) pages.push(await fitPaperPage(page));
            const chars = pages.reduce((n, p) => n + p.length, 0);
            if (chars > PAGES_MAX_CHARS) {
              out = {
                name,
                kind: 'refused',
                reason: `these ${pages.length} pages are ${formatBytes(chars)}; send fewer pages or a PDF`,
              };
            } else {
              out = outcomeOf(name, await documentsApi.upload({ pages, source: 'photo' }, onSent));
            }
          } else {
            const f = next.file as File;
            const paper = await fitPaperPhoto(f);
            const said = fittedWords(paper);
            if (said) setFitNote((prev) => ({ ...prev, [key]: said }));
            out = outcomeOf(
              name,
              await documentsApi.upload(
                {
                  contentBase64: paper.base64,
                  filename: paper.filename,
                  mimeType: paper.mimeType ?? mimeFor(f),
                },
                onSent,
              ),
            );
          }
        } catch (e) {
          // A lost answer is not a refusal: the gateway reads before it files,
          // so the paper may be filed already. Keep the File; a resend of the
          // same bytes is answered 'already on file' by the sha256 dedupe.
          out =
            failureReason(e) === 'no answer came back'
              ? { name, kind: 'lost' }
              : { name, kind: 'refused', reason: failureReason(e) };
        }
        if (out.kind === 'lost') kept.current.set(key, next);
        else kept.current.delete(key);
        settle(key, out);
      }
    } finally {
      draining.current = false;
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['receipts-next'] });
    }
  }, [qc]);

  useEffect(() => {
    const resume = () => {
      if (queue.current.length > 0) void drain();
    };
    window.addEventListener('online', resume);
    return () => window.removeEventListener('online', resume);
  }, [drain]);

  const sendAgain = (key: number) => {
    const item = kept.current.get(key);
    if (!item) return;
    kept.current.delete(key);
    setOutcomes((prev) => prev.map((o) => (o.key === key ? { name: itemName(item), kind: 'waiting', key } : o)));
    queue.current.push(item);
    void drain();
  };

  const take = (files: FileList | File[] | null) => {
    if (!rid) return;
    const { accepted, errors } = validateSelection(files, {
      accept: isDeskFile,
      maxBytes: MAX_UPLOAD_BYTES,
      kindLabel: 'a photo, a PDF or an e-invoice file (.xml or .zip)',
    });
    // Read the selection before clearing the input, so the same file can be
    // chosen again and still fire a change.
    resetFileInput(input.current);
    const chosen = Array.from(files ?? []);
    if (chosen.length > PAGES_MAX && chosen.every(isImageFile)) {
      // Dropping the 11th photo silently would file a paper with a page missing.
      setStaged(null);
      setSkipped([
        `${chosen.length} photos are more than one paper can take (at most ${PAGES_MAX} pages). Choose up to ${PAGES_MAX} at a time, and send the rest as another paper.`,
      ]);
      return;
    }
    setSkipped(errors);
    if (accepted.length >= PAGES_MIN && accepted.every(isImageFile)) {
      // Several photos: ask whether they are pages of one paper before anything is sent.
      setStaged(accepted);
      setAsOne(false);
      return;
    }
    enqueue(accepted.map((file) => ({ key: nextKey.current++, file })));
  };

  const enqueue = (joined: QItem[]) => {
    if (!joined.length) return;
    const rows = joined.map((i) => ({ key: i.key, name: itemName(i), kind: 'waiting' as const }));
    // A new batch on an idle strip replaces the last batch's list; a batch
    // dropped while filing, or while earlier papers wait for a signal, joins
    // the list being filed.
    const joinsRunningBatch = draining.current || queue.current.length > 0;
    if (!joinsRunningBatch) kept.current.clear();
    setOutcomes((prev) => (joinsRunningBatch ? [...prev, ...rows] : rows));
    queue.current.push(...joined);
    void drain();
  };

  const fileStaged = () => {
    if (!staged) return;
    const files = staged;
    setStaged(null);
    enqueue(
      asOne ? [{ key: nextKey.current++, pages: files }] : files.map((file) => ({ key: nextKey.current++, file })),
    );
  };

  const move = (i: number, by: -1 | 1) =>
    setStaged((prev) => {
      if (!prev || i + by < 0 || i + by >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });

  if (!rid) return null;

  return (
    <section aria-label="Add papers" className="mb-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files);
        }}
        className="flex flex-wrap items-center gap-3 rounded-xl px-4 py-3"
        style={{
          border: `1px dashed ${over ? 'var(--seal, #1A5E6B)' : 'var(--paper-3, #D9D1C2)'}`,
          background: over ? 'var(--seal-tint, rgba(26,94,107,.10))' : 'var(--paper-1, #F3EFE6)',
        }}
      >
        <button
          type="button"
          className="rc-ink"
          onClick={() => input.current?.click()}
          style={{
            fontFamily: SANS,
            fontSize: 12.5,
            fontWeight: 600,
            padding: '6px 12px',
            minHeight: 44,
            borderRadius: 8,
            border: '1px solid var(--seal, #1A5E6B)',
            background: 'transparent',
            color: 'var(--seal-deep, #14515C)',
            cursor: 'pointer',
          }}
        >
          Add papers
        </button>
        {busy && <span style={quiet}>Filing… papers added now wait their turn.</span>}
        <span style={quiet}>
          Drop or choose a photo, a PDF, or the e-invoice file (.xml, or the .zip it came in).
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept={DESK_ACCEPT}
          aria-label="Choose papers to file"
          onChange={(e) => take(e.target.files)}
          style={{ display: 'none' }}
        />
        <button
          type="button"
          className="rc-ink ml-auto"
          aria-expanded={showArrivals}
          onClick={() => setShowArrivals((v) => !v)}
          style={{
            fontFamily: MONO,
            fontSize: 11,
            minHeight: 44,
            fontWeight: 600,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            border: 'none',
            background: 'transparent',
            color: 'var(--ink-4, #665D50)',
            cursor: 'pointer',
          }}
        >
          {showArrivals ? 'Hide arrived by email' : 'Arrived by email'}
        </button>
      </div>

      {staged && (
        <div role="group" aria-label="These photos" className="mt-2" style={line}>
          <button
            type="button"
            className="rc-ink"
            aria-pressed={asOne}
            onClick={() => setAsOne((v) => !v)}
            style={{ ...actionStyle, minWidth: 44, minHeight: 44, fontWeight: asOne ? 700 : 600 }}
          >
            These are pages of one paper
          </button>
          <style>{`@keyframes rc-page-in { from { opacity: 0 } to { opacity: 1 } }`}</style>
          <ol style={{ listStyle: 'none', padding: 0, margin: '6px 0' }}>
            {staged.map((f, i) => (
              <li key={`${f.name}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px 0' }}>
                {asOne && thumbs[i] && (
                  <img
                    src={thumbs[i]}
                    alt=""
                    width={36}
                    height={48}
                    style={{
                      objectFit: 'cover',
                      borderRadius: 4,
                      animation: reduced ? undefined : `rc-page-in 160ms ${HOUSE_EASE} both`,
                    }}
                  />
                )}
                <span>
                  {asOne ? `Page ${i + 1}: ` : ''}
                  {f.name}
                </span>
                {asOne && (
                  <>
                    <button
                      type="button"
                      className="rc-ink"
                      aria-label={`Move ${f.name} up`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                      style={{ ...actionStyle, width: 44, height: 44, padding: 0 }}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="rc-ink"
                      aria-label={`Move ${f.name} down`}
                      disabled={i === staged.length - 1}
                      onClick={() => move(i, 1)}
                      style={{ ...actionStyle, width: 44, height: 44, padding: 0 }}
                    >
                      Down
                    </button>
                  </>
                )}
              </li>
            ))}
          </ol>
          <button type="button" className="rc-ink" onClick={fileStaged} style={{ ...actionStyle, minHeight: 44 }}>
            {asOne ? `File these ${staged.length} pages as one paper` : `File these ${staged.length} photos, each on its own`}
          </button>{' '}
          <button type="button" className="rc-ink" onClick={() => setStaged(null)} style={{ ...actionStyle, minHeight: 44 }}>
            Cancel
          </button>
        </div>
      )}

      {(outcomes.length > 0 || skipped.length > 0) && (
        <ul aria-live="polite" className="mt-2" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {skipped.map((s) => (
            <li key={s} style={line}>
              {s}
            </li>
          ))}
          {outcomes.map((o) => (
            <li key={o.key} style={{ ...line, padding: '3px 0' }}>
              <strong style={{ fontWeight: 600 }}>{o.name}</strong>
              {' — '}
              {o.kind === 'waiting' && 'waiting to be filed'}
              {o.kind === 'sending' &&
                (o.sent === undefined ? (
                  'filing…'
                ) : o.sent < 1 ? (
                  <>
                    sending {Math.round(o.sent * 100)}%
                    <span
                      role="progressbar"
                      aria-label={`Sending ${o.name}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(o.sent * 100)}
                      style={{
                        display: 'block',
                        height: 2,
                        marginTop: 2,
                        background: 'var(--seal, #1A5E6B)',
                        transformOrigin: 'left',
                        // A value display, not an animation: no transition, so reduced motion is identical.
                        transform: `scaleX(${o.sent})`,
                      }}
                    />
                  </>
                ) : (
                  'reading the paper…'
                ))}
              {o.kind === 'offline' && 'waiting for a signal'}
              {o.kind === 'lost' && (
                <>
                  No answer came back. It may already be filed; Send again is safe.{' '}
                  <button
                    type="button"
                    className="rc-ink"
                    onClick={() => sendAgain(o.key)}
                    style={{ ...linkStyle, minWidth: 44, minHeight: 44, padding: '0 8px' }}
                  >
                    Send again
                  </button>
                </>
              )}
              {o.kind === 'refused' && <>not filed: {o.reason}</>}
              {o.kind === 'filed' && (
                <>
                  filed.{' '}
                  <button type="button" className="rc-ink" onClick={() => onOpen(o.documentId)} style={openStyle}>
                    Open it
                  </button>
                  {o.note && <span style={quiet}> {o.note}</span>}
                </>
              )}
              {o.kind === 'on_file' && (
                <>
                  {o.reason}{' '}
                  {o.documentId && (
                    <button type="button" className="rc-ink" onClick={() => onOpen(o.documentId as string)} style={openStyle}>
                      Open the paper on file
                    </button>
                  )}
                </>
              )}
              {fitNote[o.key] && o.kind !== 'waiting' && <span style={quiet}> {fitNote[o.key]}</span>}
              {(o.kind === 'filed' || o.kind === 'on_file') &&
                o.linkRefused.map((r) => (
                  <span key={r} style={{ ...quiet, display: 'block' }}>
                    {r}
                  </span>
                ))}
            </li>
          ))}
        </ul>
      )}

      {showArrivals && (
        <div className="mt-2" aria-label="Files that arrived by email">
          {arrivalsQ.isError ? (
            <p role="alert" style={line}>
              The emailed files could not be read: {failureReason(arrivalsQ.error)}. This is not an empty list.
            </p>
          ) : !arrivalsQ.data ? (
            <p style={quiet}>Reading the emailed files…</p>
          ) : arrivalsQ.data.items.length === 0 ? (
            <p style={quiet}>No file has arrived by email.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {arrivalsQ.data.items.map((a) => (
                <li key={a.id} style={{ ...line, padding: '3px 0' }}>
                  <strong style={{ fontWeight: 600 }}>{a.filename ?? 'a file with no name'}</strong>
                  {' · '}
                  {fmtDate(a.arrivedAt)}
                  {' · '}
                  {ARRIVAL_WORDS[a.state]}
                  {a.documentId && (
                    <>
                      {' '}
                      <button type="button" className="rc-ink" onClick={() => onOpen(a.documentId as string)} style={linkStyle}>
                        Open
                      </button>
                    </>
                  )}
                  {a.reason && <span style={{ ...quiet, display: 'block' }}>{a.reason}</span>}
                </li>
              ))}
              {arrivalsQ.data.more && (
                <li style={quiet}>Only the newest 30 are shown; older ones are not counted here.</li>
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

const linkStyle = {
  fontFamily: SANS,
  fontSize: 12,
  fontWeight: 600,
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: 'var(--seal-deep, #14515C)',
  textDecoration: 'underline',
  cursor: 'pointer',
} as const;

// 44 px hit area with the row's line height unchanged: the padding is paid back
// by a negative margin.
const openStyle = { ...linkStyle, padding: '13px 8px', margin: '-13px 0' } as const;

const actionStyle = {
  fontFamily: SANS,
  fontSize: 12.5,
  fontWeight: 600,
  padding: '0 12px',
  borderRadius: 8,
  border: '1px solid var(--seal, #1A5E6B)',
  background: 'transparent',
  color: 'var(--seal-deep, #14515C)',
  cursor: 'pointer',
} as const;

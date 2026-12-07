/**
 * See a picture or a PDF a letter carried without leaving Mail (r113 mail-gap g6).
 *
 * A file whose sender called it a PNG, JPEG, GIF, WebP or PDF (by type or by name; never SVG), and
 * that is at most 15 MB, opens in the existing Sheet. The bytes come from the same five-minute
 * address as "Open" (GET /mail/attachments/:id/link), fetched as a blob, and what they are is read
 * from their first bytes, never from the sender's word: a "PDF" whose bytes are HTML is not drawn,
 * and the reader is offered it as a file in a new tab, as before. A picture is an <img>; a PDF is an
 * <iframe> on a blob URL typed application/pdf, so the browser's own viewer draws it and nothing
 * the sender wrote runs in the app's origin. Every blob URL is revoked when it is replaced or the
 * sheet closes, and a fetch still running is aborted.
 *
 * Previous / next move between the same letter's files that can be shown, as an instant swap: no
 * slide (ADR 0112). The Sheet's own entrance belongs to Sheet; this adds no motion of its own, so
 * there is nothing to stop under reduced motion.
 *
 * Rejected (session's call, founder delegated 2026-11-07): an iframe on the signed storage URL
 * (the storage serves the sender's mime type, so an HTML file called a PDF would render as a page);
 * a sliding carousel (ADR 0112).
 */
import { useEffect, useState } from 'react';
import { Sheet } from '@/components/mudavym/Sheet';
import { apiClient } from '../../../services/api/client';
import { fileOpenFailWords, fileSizeWords, type MailAttachment } from './mail-format';

export const PREVIEW_MAX_BYTES = 15 * 1024 * 1024;
const FULL = ['full'] as const;

const HINT_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/gif', 'image/webp', 'application/pdf']);
const HINT_NAME = /\.(png|jpe?g|gif|webp|pdf)$/i;

/**
 * Worth trying in the sheet: the sender says PNG, JPEG, GIF, WebP or PDF, and it is not over 15 MB.
 * SVG is never in that list, and sniffKind never answers SVG either, so an SVG is never drawn.
 */
export function mayPreview(f: Pick<MailAttachment, 'filename' | 'mimeType' | 'sizeBytes' | 'removedAt'>): boolean {
  if (f.removedAt) return false;
  const mime = (f.mimeType ?? '').toLowerCase().split(';')[0].trim();
  if (typeof f.sizeBytes === 'number' && f.sizeBytes > PREVIEW_MAX_BYTES) return false;
  return HINT_MIME.has(mime) || (!mime || mime === 'application/octet-stream' ? HINT_NAME.test(f.filename) : false);
}

export type SniffedKind = 'png' | 'jpeg' | 'gif' | 'webp' | 'pdf';
export const SNIFFED_MIME: Record<SniffedKind, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** What the first bytes say the file is; null for anything else (SVG and HTML included). */
export function sniffKind(b: Uint8Array): SniffedKind | null {
  const at = (i: number, bytes: number[]) => bytes.every((x, k) => b[i + k] === x);
  const ascii = (i: number, s: string) => at(i, [...s].map((c) => c.charCodeAt(0)));
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp';
  if (ascii(0, '%PDF-')) return 'pdf';
  return null;
}

type Shown =
  | { state: 'reading' }
  | { state: 'shown'; kind: SniffedKind; src: string }
  | { state: 'not-shown'; why: 'kind' | 'size' | 'fetch'; url: string }
  | { state: 'failed'; words: string };

async function readBytes(f: MailAttachment, signal: AbortSignal): Promise<Shown> {
  let url: string;
  try {
    url = (await apiClient.get<{ url: string }>(`/mail/attachments/${encodeURIComponent(f.id)}/link`)).data.url;
  } catch (err) {
    return { state: 'failed', words: fileOpenFailWords(err) };
  }
  let bytes: ArrayBuffer;
  try {
    const res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(String(res.status));
    const said = Number(res.headers.get('content-length'));
    if (Number.isFinite(said) && said > PREVIEW_MAX_BYTES) return { state: 'not-shown', why: 'size', url };
    bytes = await res.arrayBuffer();
  } catch (err) {
    if (signal.aborted) throw err;
    // Storage that does not let this page read the bytes (CORS) still lets a new tab open them.
    return { state: 'not-shown', why: 'fetch', url };
  }
  if (bytes.byteLength > PREVIEW_MAX_BYTES) return { state: 'not-shown', why: 'size', url };
  const kind = sniffKind(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!kind) return { state: 'not-shown', why: 'kind', url };
  // Typed by what the bytes are, never by what the sender said.
  return { state: 'shown', kind, src: URL.createObjectURL(new Blob([bytes], { type: SNIFFED_MIME[kind] })) };
}

const NOT_SHOWN_WORDS = {
  kind: 'This file is not a picture or a PDF, whatever it was called, so it is not shown here.',
  size: 'This file is over 15 MB, so it is not shown here.',
  fetch: 'This file could not be read into Mail just now.',
} as const;

const ACT = {
  background: 'none',
  border: 0,
  padding: '10px 4px',
  minHeight: 44,
  cursor: 'pointer',
  fontSize: 12.5,
  fontWeight: 600,
  color: 'var(--seal-deep, #14515C)',
} as const;

export function FilePreviewSheet({
  files,
  index,
  onIndex,
  onClose,
}: {
  /** The files previous / next move between, in the letter's order. */
  files: readonly MailAttachment[];
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const f = index === null ? null : files[index] ?? null;
  const [shown, setShown] = useState<Shown>({ state: 'reading' });

  // Keyed by the file's id, not the object: a list re-read (the poll) must not read the bytes again.
  const fid = f?.id ?? null;
  useEffect(() => {
    if (!f) return;
    const ctl = new AbortController();
    let made: string | null = null;
    setShown({ state: 'reading' });
    readBytes(f, ctl.signal).then(
      (s) => {
        if (s.state === 'shown') made = s.src;
        if (ctl.signal.aborted) {
          if (made) URL.revokeObjectURL(made);
          return;
        }
        setShown(s);
      },
      () => undefined,
    );
    return () => {
      ctl.abort();
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fid]);

  if (!f || index === null) return null;
  const many = files.length > 1;
  return (
    <Sheet open onClose={onClose} label={`${f.filename}, shown here as the letter carried it. Closing it changes nothing.`} eyebrow="Mail" title={f.filename} detents={FULL}>
      <div data-testid="file-preview" className="grid gap-3" style={{ padding: '4px 16px 24px' }}>
        {shown.state === 'reading' && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-4, #665D50)' }}>Reading the file…</p>}
        {shown.state === 'shown' &&
          (shown.kind === 'pdf' ? (
            <iframe
              data-testid="file-preview-pdf"
              title={f.filename}
              src={shown.src}
              style={{ width: '100%', height: '70vh', border: '1px solid var(--paper-2, #EAE4D8)', borderRadius: 8 }}
            />
          ) : (
            <img
              data-testid="file-preview-image"
              src={shown.src}
              alt={f.filename}
              style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', justifySelf: 'center' }}
            />
          ))}
        {shown.state === 'not-shown' && (
          <p data-testid="file-preview-not-shown" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
            {NOT_SHOWN_WORDS[shown.why]}{' '}
            <a href={shown.url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}>
              Open {f.filename} in a new tab
            </a>{' '}
            (this link works for five minutes).
          </p>
        )}
        {shown.state === 'failed' && (
          <p role="alert" data-testid="file-preview-failed" style={{ margin: 0, fontSize: 12.5, color: 'var(--alarm-deep, #8C3322)' }}>
            {shown.words}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
          {fileSizeWords(f.sizeBytes) && <span>{fileSizeWords(f.sizeBytes)}</span>}
          {many && (
            <>
              <span data-testid="file-preview-place">
                {index + 1} of {files.length}
              </span>
              <button type="button" style={ACT} disabled={index === 0} onClick={() => onIndex(index - 1)}>
                Previous file
              </button>
              <button type="button" style={ACT} disabled={index === files.length - 1} onClick={() => onIndex(index + 1)}>
                Next file
              </button>
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}

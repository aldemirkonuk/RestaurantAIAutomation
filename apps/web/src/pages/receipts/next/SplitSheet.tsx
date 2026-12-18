/**
 * ONE PDF, SEVERAL PAPERS (r114 invoices-r114-7; gateway r113-8, #3033/#3034).
 *
 * A vendor that mails five invoices as one PDF made one paper of them. On an
 * unverified PDF paper, an owner or a manager opens "Split into papers": every
 * page as a thumbnail, and a cut toggle between each pair. The cuts start where
 * the text layer's invoice number changes, when one is read. Sending POSTs
 * `/procurement/documents/:id/split` with `{ranges}`; each part's outcome and
 * any refusal are said in the server's words.
 *
 * Each part is read by the intake one after another inside the request, about
 * as long as one upload each, so the request waits that long per part instead
 * of the client's 30 s default (the session's call, BUILD-invoices-fix-r114).
 * When no answer comes back the papers may still be filing, so the sheet says
 * to look at the list before sending again: a resend after the bundle was
 * replaced is refused.
 *
 * Motion (ADR 0112, MOTIONS.md `rc-split-sheet`): the sheet enters over 280 ms
 * on the house curve; under reduced motion nothing animates, no fade either;
 * closing has no exit animation.
 */
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { apiClient } from '../../../services/api/client';
import { useReducedMotion } from '../../../lib/mudavym/motion';
import { serverMessage } from './rc2-format';

export interface PageRange {
  from: number;
  to: number;
}

interface SplitPart extends PageRange {
  documentId: string | null;
  alreadyOnFile: boolean;
  error: string | null;
}

/** How long the request may take for each part: one upload's read, with room. */
export const SPLIT_WAIT_PER_PART_MS = 45_000;
const ENTRY_MS = 280;
const HOUSE = 'cubic-bezier(0.16, 1, 0.3, 1)';

const NUMBER_RE = /\b(?:invoice|inv|fatura|bill|rechnung|facture)\b[^0-9\n]{0,24}?([A-Z]{0,4}[-/]?\d[A-Z0-9\-/]{2,})/i;

/** The invoice number a page's text prints, or null when none is read. */
export function paperNumberOf(text: string): string | null {
  const m = NUMBER_RE.exec(text);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Default cuts: after page i when page i+1 prints a number and it is not the
 * number last read. A page that prints none belongs with the paper before it.
 */
export function defaultCuts(numbers: Array<string | null>): number[] {
  const cuts: number[] = [];
  let last: string | null = null;
  numbers.forEach((n, i) => {
    if (n !== null && last !== null && n !== last) cuts.push(i);
    if (n !== null) last = n;
  });
  return cuts;
}

/** The page ranges the cuts make: a cut k sits between page k and page k + 1. */
export function rangesFromCuts(pageCount: number, cuts: Iterable<number>): PageRange[] {
  const sorted = [...new Set(cuts)].filter((k) => k >= 1 && k < pageCount).sort((a, b) => a - b);
  const out: PageRange[] = [];
  let from = 1;
  for (const k of sorted) {
    out.push({ from, to: k });
    from = k + 1;
  }
  if (pageCount >= 1) out.push({ from, to: pageCount });
  return out;
}

const pagesWords = (r: PageRange) => (r.from === r.to ? `Page ${r.from}` : `Pages ${r.from} to ${r.to}`);

function partWords(p: SplitPart): string {
  if (p.error) return `${pagesWords(p)}: ${p.error}`;
  if (p.alreadyOnFile) return `${pagesWords(p)}: already on file as a paper.`;
  if (p.documentId) return `${pagesWords(p)}: filed as its own paper.`;
  return `${pagesWords(p)}: not filed.`;
}

const BTN = { minHeight: 44, padding: '0 14px', fontSize: 13 } as const;

type Pdf = { numPages: number; getPage: (n: number) => Promise<any> };

export function SplitSheet({ docId, url, onClose }: { docId: string; url: string; onClose: (split: boolean) => void }) {
  const reduced = useReducedMotion();
  const sheet = useRef<HTMLDivElement>(null);
  const thumbs = useRef<Array<HTMLCanvasElement | null>>([]);
  const [readFailed, setReadFailed] = useState(false);
  const [cuts, setCuts] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const [parts, setParts] = useState<SplitPart[]>([]);
  const [split, setSplit] = useState(false);
  // A cut the person set before the pages finished reading is theirs: the
  // default cuts never overwrite it.
  const touched = useRef(false);

  // Entry only. Reduced motion: no animation at all, not even the fade.
  useEffect(() => {
    const el = sheet.current;
    if (reduced || !el || typeof el.animate !== 'function') return;
    el.animate(
      [
        { transform: 'translateY(16px)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: ENTRY_MS, easing: HOUSE, fill: 'both' },
    );
    // The entry runs once, on open; a later change of setting does not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Read the file, then draw and read each page once its canvas is on screen.
  const [pdf, setPdf] = useState<Pdf | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { loadPdfjs } = await import('../../../components/documents/OriginalBoxedPage');
        const pdfjs = await loadPdfjs();
        const doc = (await pdfjs.getDocument({ url }).promise) as Pdf;
        if (live) setPdf(doc);
      } catch {
        if (live) setReadFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [url]);
  const pageCount = pdf?.numPages ?? null;

  useEffect(() => {
    if (!pdf) return;
    let live = true;
    void (async () => {
      const numbers: Array<string | null> = [];
      try {
        for (let n = 1; n <= pdf.numPages; n++) {
          const page = await pdf.getPage(n);
          const text = await page.getTextContent().catch(() => ({ items: [] }));
          numbers.push(paperNumberOf((text.items as Array<{ str?: string }>).map((t) => t.str ?? '').join(' ')));
          const canvas = thumbs.current[n - 1];
          const ctx = canvas?.getContext('2d');
          if (live && canvas && ctx) {
            const base = page.getViewport({ scale: 1 });
            const vp = page.getViewport({ scale: 96 / base.width });
            canvas.width = vp.width;
            canvas.height = vp.height;
            await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
          }
        }
      } catch {
        // A page that cannot be drawn keeps its blank tile; the cuts still work.
      }
      if (live && !touched.current) setCuts(new Set(defaultCuts(numbers)));
    })();
    return () => {
      live = false;
    };
  }, [pdf]);

  useEffect(() => {
    sheet.current?.focus();
  }, []);

  const ranges = pageCount ? rangesFromCuts(pageCount, cuts) : [];
  const toggle = (k: number) => {
    touched.current = true;
    setCuts((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const send = async () => {
    setBusy(true);
    setParts([]);
    setSaid(`Filing ${ranges.length} papers. Each is read as it is filed, so this can take a while.`);
    try {
      const { data } = await apiClient.post<{ parts: SplitPart[] }>(
        `/procurement/documents/${encodeURIComponent(docId)}/split`,
        { ranges },
        { timeout: SPLIT_WAIT_PER_PART_MS * ranges.length },
      );
      setParts(data.parts ?? []);
      setSaid(`Split into ${ranges.length} papers. This one is replaced by them.`);
      setSplit(true);
    } catch (e) {
      const r = (e as { response?: { data?: { parts?: SplitPart[] } } } | null)?.response;
      setParts(r?.data?.parts ?? []);
      setSaid(
        r
          ? serverMessage(e, 'The split was refused.')
          : 'No answer came back. The papers may still be filing: close this and look at the list before sending again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,16,10,0.32)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby="split-sheet-title"
        tabIndex={-1}
        data-testid="split-sheet"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) onClose(split);
        }}
        style={{ background: 'var(--paper-0, #FBF8F2)', width: 'min(720px, 100%)', maxHeight: '88vh', overflowY: 'auto', padding: 16, borderRadius: '14px 14px 0 0' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h2 id="split-sheet-title" style={{ flex: 1, fontSize: 16, margin: 0 }}>
            Split into papers
          </h2>
          <button type="button" style={BTN} disabled={busy} onClick={() => onClose(split)}>
            Close
          </button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--ink-2, #4F473C)', margin: '6px 0 10px' }}>
          Cut between the pages where one paper ends and the next begins. Every page goes to exactly one paper.
        </p>
        {readFailed && <p role="status">This PDF could not be read here, so its pages cannot be shown.</p>}
        {pageCount === null && !readFailed && <p role="status">Reading the pages.</p>}
        <ol aria-label="Pages" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
          {Array.from({ length: pageCount ?? 0 }, (_, i) => i + 1).map((n) => (
            <li key={n} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <figure style={{ margin: 0, textAlign: 'center', fontSize: 11 }}>
                <canvas
                  ref={(el) => {
                    thumbs.current[n - 1] = el;
                  }}
                  aria-hidden="true"
                  style={{ width: 96, minHeight: 124, background: 'var(--paper-1, #F3EEE4)', display: 'block' }}
                />
                <figcaption>Page {n}</figcaption>
              </figure>
              {n < (pageCount ?? 0) && (
                <button
                  type="button"
                  aria-pressed={cuts.has(n)}
                  aria-label={`Cut after page ${n}`}
                  disabled={busy || split}
                  onClick={() => toggle(n)}
                  style={{ minWidth: 44, minHeight: 44, fontSize: 18, fontWeight: cuts.has(n) ? 700 : 400 }}
                >
                  {cuts.has(n) ? '|' : '·'}
                </button>
              )}
            </li>
          ))}
        </ol>
        {pageCount !== null && (
          <p data-testid="split-ranges" style={{ fontSize: 12.5, margin: '10px 0 0' }}>
            {ranges.length < 2 ? 'No cut yet: this stays one paper.' : `${ranges.length} papers: ${ranges.map(pagesWords).join('; ')}.`}
          </p>
        )}
        <button
          type="button"
          style={{ ...BTN, marginTop: 10, fontWeight: 600 }}
          disabled={busy || split || ranges.length < 2}
          onClick={() => void send()}
        >
          {ranges.length >= 2 ? `Split into ${ranges.length} papers` : 'Split'}
        </button>
        <div aria-live="polite" data-testid="split-said" style={{ fontSize: 12.5, marginTop: 8 }}>
          {said && <p style={{ margin: 0 }}>{said}</p>}
          {parts.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {parts.map((p) => (
                <li key={`${p.from}-${p.to}`}>{partWords(p)}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The action on an unverified PDF paper. Owners and managers only, as the
 * route is (`paper_split`); a photo or a paper with no stored file offers none.
 */
export function SplitPaperAction({
  docId,
  original,
  onDone,
}: {
  docId: string;
  original: { imageUrl?: string | null; content_type?: string | null; filename?: string | null } | null | undefined;
  onDone: () => void;
}) {
  const { activeRole, user } = useAuth();
  const [open, setOpen] = useState(false);
  const role = String(activeRole ?? user?.role ?? '').toLowerCase();
  if (role !== 'owner' && role !== 'manager') return null;
  const url = original?.imageUrl;
  const isPdf = original?.content_type === 'application/pdf' || /\.pdf$/i.test(original?.filename ?? '');
  if (!url || !isPdf) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <button type="button" style={BTN} onClick={() => setOpen(true)}>
        Split into papers
      </button>
      {open && (
        <SplitSheet
          docId={docId}
          url={url}
          onClose={(split) => {
            setOpen(false);
            if (split) onDone();
          }}
        />
      )}
    </div>
  );
}

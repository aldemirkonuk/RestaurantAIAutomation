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
 * Motion (ADR 0112, MOTIONS.md `rc-split-sheet`): the sheet is the shared
 * `components/mudavym/Sheet`, so it enters, closes, keeps focus inside, returns
 * focus and holds the page still exactly as every other sheet does; under
 * reduced motion nothing animates. While a split is being sent, Close, Esc and
 * a click outside leave the sheet where it is, so the answer is not lost.
 */
import { ActButton } from '../../../components/mudavym/ActButton';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { apiClient } from '../../../services/api/client';
import { Sheet } from '@/components/mudavym/Sheet';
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

type Pdf = { numPages: number; getPage: (n: number) => Promise<any> };

export function SplitSheet({ docId, url, onClose }: { docId: string; url: string; onClose: (split: boolean) => void }) {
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
    <Sheet
      open
      onClose={() => {
        if (!busy) onClose(split);
      }}
      label="Split into papers. Each paper you cut out is filed on its own and replaces this one; closing writes nothing."
      title="Split into papers"
      closeLabel="Close"
    >
      <div data-testid="split-sheet">
        <p style={{ fontSize: 14, color: 'var(--ink-2, #4F473C)', margin: '6px 0 10px' }}>
          Cut between the pages where one paper ends and the next begins. Every page goes to exactly one paper.
        </p>
        {readFailed && <p role="status">This PDF could not be read here, so its pages cannot be shown.</p>}
        {pageCount === null && !readFailed && <p role="status">Reading the pages.</p>}
        <ol aria-label="Pages" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
          {Array.from({ length: pageCount ?? 0 }, (_, i) => i + 1).map((n) => (
            <li key={n} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <figure style={{ margin: 0, textAlign: 'center', fontSize: 12 }}>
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
                <button className="bk-link"
                  type="button"
                  aria-pressed={cuts.has(n)}
                  aria-label={`Cut after page ${n}`}
                  disabled={busy || split}
                  onClick={() => toggle(n)}
                  style={{ minWidth: 44 }}
                >
                  {cuts.has(n) ? '|' : '·'}
                </button>
              )}
            </li>
          ))}
        </ol>
        {pageCount !== null && (
          <p data-testid="split-ranges" style={{ fontSize: 14, margin: '10px 0 0' }}>
            {ranges.length < 2 ? 'No cut yet: this stays one paper.' : `${ranges.length} papers: ${ranges.map(pagesWords).join('; ')}.`}
          </p>
        )}
        <ActButton className="bk-btn"
          tone="none"
          state={busy ? 'busy' : 'idle'}
          doneLabel=""
          style={{ marginTop: 12 }}
          disabled={split || ranges.length < 2}
          onClick={() => void send()}
        >
          {ranges.length >= 2 ? `Split into ${ranges.length} papers` : 'Split'}
        </ActButton>
        <div aria-live="polite" data-testid="split-said" style={{ fontSize: 14, marginTop: 8 }}>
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
    </Sheet>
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
      <button className="bk-btn" type="button"  onClick={() => setOpen(true)}>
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

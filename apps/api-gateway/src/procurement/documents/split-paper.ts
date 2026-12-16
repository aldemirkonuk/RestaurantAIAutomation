import { PDFDocument } from "pdf-lib";

/**
 * ONE PDF, MANY PAPERS (r113 invoices-r113-8, DD-r112-47).
 *
 * A vendor that mails five invoices as one PDF made one paper of them: one
 * number, one total, five papers' lines, and nothing ties out. A person names
 * the page ranges, and each range becomes its own PDF that goes through the
 * normal intake. The bundle is kept (TTK 82) and marked superseded.
 *
 * The same pages of the same bundle give the same bytes, so the same sha256,
 * so a retried split meets the intake's own dedup (uq_pd_restaurant_sha256)
 * instead of filing a second copy. As in compose-pages.ts (#2262), nothing in
 * a child may depend on the clock or the library's version stamp: the dates,
 * producer and creator are fixed and object streams are off.
 */

export interface PageRange {
  /** First page, counted from 1. */
  from: number;
  /** Last page, inclusive. */
  to: number;
}

/** A bundle splits into at most this many papers in one request. */
export const MAX_PARTS = 20;
const FIXED_DATE = new Date(Date.UTC(2000, 0, 1, 0, 0, 0));

export class SplitPaperError extends Error {}

const pages = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

/**
 * The ranges as sent, read against the bundle's page count, or a sentence
 * saying why not. Every page must be in exactly one range: a page left out
 * would be a paper nobody files, and a page in two would be billed twice.
 */
export function readRanges(raw: unknown, pageCount: number): { ranges: PageRange[] } | { refused: string } {
  if (!Array.isArray(raw) || raw.length === 0)
    return { refused: "Send the page ranges as a list, such as [{from: 1, to: 2}, {from: 3, to: 3}]." };
  if (raw.length < 2) return { refused: "One range is the whole paper, so there is nothing to split. Name at least two." };
  if (raw.length > MAX_PARTS)
    return { refused: `A paper splits into at most ${MAX_PARTS} papers at once, and ${raw.length} were named.` };
  const ranges: PageRange[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] as { from?: unknown; to?: unknown } | null;
    const from = r?.from;
    const to = r?.to;
    if (typeof from !== "number" || typeof to !== "number" || !Number.isInteger(from) || !Number.isInteger(to))
      return { refused: `Range ${i + 1} does not name its first and last page as whole numbers.` };
    if (from < 1 || to > pageCount || from > to)
      return { refused: `Range ${i + 1} (${from} to ${to}) is not inside the paper's ${pages(pageCount)}.` };
    ranges.push({ from, to });
  }
  const seen = new Array<number>(pageCount + 1).fill(0);
  for (const r of ranges) for (let p = r.from; p <= r.to; p++) seen[p]++;
  const twice = seen.flatMap((n, p) => (p > 0 && n > 1 ? [p] : []));
  if (twice.length) return { refused: `Page ${twice.join(", ")} ${twice.length === 1 ? "is" : "are"} in more than one range. Each page belongs to one paper.` };
  const missing = seen.flatMap((n, p) => (p > 0 && n === 0 ? [p] : []));
  if (missing.length)
    return { refused: `Page ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} in no range. Every page of the paper goes to one of the papers.` };
  return { ranges };
}

/** The bundle's page count, or a sentence when the bytes are not a PDF we can open. */
export async function pageCountOf(bytes: Buffer): Promise<number> {
  try {
    const pdf = await PDFDocument.load(new Uint8Array(bytes), { updateMetadata: false });
    return pdf.getPageCount();
  } catch {
    throw new SplitPaperError("The stored file could not be opened as a PDF, so it cannot be split.");
  }
}

/**
 * Each range as its own PDF, pages in the bundle's order. Pure and
 * deterministic: the same bytes and ranges give the same output bytes.
 */
export async function splitPdf(bytes: Buffer, ranges: PageRange[]): Promise<Buffer[]> {
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(new Uint8Array(bytes), { updateMetadata: false });
  } catch {
    throw new SplitPaperError("The stored file could not be opened as a PDF, so it cannot be split.");
  }
  const out: Buffer[] = [];
  for (const r of ranges) {
    const child = await PDFDocument.create({ updateMetadata: false });
    child.setProducer("Mudavym");
    child.setCreator("Mudavym");
    child.setCreationDate(FIXED_DATE);
    child.setModificationDate(FIXED_DATE);
    const idx = Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from - 1 + i);
    for (const page of await child.copyPages(src, idx)) child.addPage(page);
    out.push(Buffer.from(await child.save({ useObjectStreams: false })));
  }
  return out;
}

/** True when the bytes start like a PDF (`%PDF`). An image is refused before it is opened. */
export function looksLikePdf(bytes: Buffer): boolean {
  return bytes.length > 4 && bytes.subarray(0, 4).toString("latin1") === "%PDF";
}

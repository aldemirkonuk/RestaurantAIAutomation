/**
 * r113 invoices-r113-8 (DD-r112-47): the page ranges and the split PDFs.
 * Every fixture is SYNTHETIC (blank pages of distinct widths).
 */
import { createHash } from "crypto";
import { PDFDocument } from "pdf-lib";
import { looksLikePdf, readRanges, splitPdf } from "./split-paper";

/** A PDF whose page i (from 1) is 100 + i points wide, so a page is known by its width. */
async function bundle(n: number): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= n; i++) pdf.addPage([100 + i, 200]);
  return Buffer.from(await pdf.save());
}
const widths = async (b: Buffer) => (await PDFDocument.load(new Uint8Array(b))).getPages().map((p) => p.getWidth());
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

describe("readRanges: every page in exactly one range", () => {
  it("takes ranges that cover every page once, in any order", () => {
    expect(readRanges([{ from: 3, to: 5 }, { from: 1, to: 2 }], 5)).toEqual({ ranges: [{ from: 3, to: 5 }, { from: 1, to: 2 }] });
  });

  it("refuses, in words, a page left out, a page twice, a range outside the paper, a reversed range, and one range", () => {
    expect(readRanges([{ from: 1, to: 2 }, { from: 4, to: 5 }], 5)).toEqual({
      refused: "Page 3 is in no range. Every page of the paper goes to one of the papers.",
    });
    expect(readRanges([{ from: 1, to: 3 }, { from: 3, to: 5 }], 5)).toEqual({
      refused: "Page 3 is in more than one range. Each page belongs to one paper.",
    });
    expect(readRanges([{ from: 1, to: 2 }, { from: 3, to: 6 }], 5)).toEqual({ refused: "Range 2 (3 to 6) is not inside the paper's 5 pages." });
    expect(readRanges([{ from: 0, to: 2 }, { from: 3, to: 5 }], 5)).toMatchObject({ refused: expect.stringMatching(/^Range 1/) });
    expect(readRanges([{ from: 2, to: 1 }, { from: 3, to: 5 }], 5)).toMatchObject({ refused: expect.stringMatching(/^Range 1/) });
    expect(readRanges([{ from: 1, to: 5 }], 5)).toEqual({ refused: "One range is the whole paper, so there is nothing to split. Name at least two." });
    expect(readRanges([{ from: 1.5, to: 2 }, { from: 3, to: 5 }], 5)).toMatchObject({ refused: expect.stringMatching(/whole numbers/) });
    expect(readRanges("1-2,3-5", 5)).toMatchObject({ refused: expect.stringMatching(/as a list/) });
    expect(readRanges(Array.from({ length: 21 }, (_, i) => ({ from: i + 1, to: i + 1 })), 21)).toMatchObject({
      refused: expect.stringMatching(/at most 20/),
    });
  });
});

describe("splitPdf: each range its own PDF, the same bytes every time", () => {
  it("copies each range's pages, in the bundle's order", async () => {
    const b = await bundle(5);
    const out = await splitPdf(b, [{ from: 1, to: 2 }, { from: 3, to: 3 }, { from: 4, to: 5 }]);
    expect(await Promise.all(out.map(widths))).toEqual([[101, 102], [103], [104, 105]]);
    expect(out.every(looksLikePdf)).toBe(true);
  });

  it("is deterministic: the same pages give the same sha256, so a retried split meets the intake's dedup", async () => {
    const b = await bundle(4);
    const a = await splitPdf(b, [{ from: 1, to: 2 }, { from: 3, to: 4 }]);
    await new Promise((r) => setTimeout(r, 5));
    const again = await splitPdf(b, [{ from: 1, to: 2 }, { from: 3, to: 4 }]);
    expect(a.map(sha)).toEqual(again.map(sha));
    expect(sha(a[0])).not.toEqual(sha(a[1]));
    const meta = await PDFDocument.load(new Uint8Array(a[0]), { updateMetadata: false });
    expect([meta.getProducer(), meta.getCreator(), meta.getCreationDate()?.toISOString()]).toEqual([
      "Mudavym",
      "Mudavym",
      "2000-01-01T00:00:00.000Z",
    ]);
  });
});

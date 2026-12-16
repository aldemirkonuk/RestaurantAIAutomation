import { PDFDocument } from "pdf-lib";
import { ScanParserService } from "./parsers/scan-parser.service";
import { newLinesOnly, onWholeFile, rereadRanges, warningsAfter } from "./menu-reread-pages";

/** r114 menu (DD-r113-26): the pure parts of reading a draft's missed pages again, and the page copy. */
const HOUSE = "11111111-1111-4111-8111-111111111111";

describe("re-read helpers", () => {
  it("merges touching missed ranges, and counts the ones with no range", () => {
    expect(
      rereadRanges([
        { kind: "truncated", pages: { first: 4, last: 6 } },
        { kind: "chunk_failed", pages: { first: 1, last: 3 } },
        { kind: "unreadable_reply", pages: { first: 9, last: 9 } },
        { kind: "truncated", pages: null },
        { kind: "page_cap", pages: { first: 121, last: 140 } },
        { kind: "ambiguous_price", pages: null },
      ]),
    ).toEqual({ ranges: [{ first: 1, last: 6 }, { first: 9, last: 9 }], unranged: 1 });
  });

  it("puts a copy's pages on the whole file, and a miss with no range on the range read", () => {
    const out = onWholeFile([{ name: "a", printed_page: 2 } as any, { name: "b", printed_page: 5 } as any], [{ kind: "chunk_failed", pages: null }], { first: 7, last: 9 });
    expect(out.items).toEqual([{ name: "a", printed_page: 8 }, { name: "b" }]);
    expect(out.warnings).toEqual([{ kind: "chunk_failed", pages: { first: 7, last: 9 } }]);
  });

  it("keeps a warning outside the ranges read, and a line the draft has is one line whatever its case or accents", () => {
    expect(warningsAfter([{ kind: "truncated", pages: { first: 1, last: 2 } }, { kind: "truncated", pages: { first: 5, last: 5 } }], [{ first: 1, last: 3 }], [])).toEqual([
      { kind: "truncated", pages: { first: 5, last: 5 } },
    ]);
    const { add, same } = newLinesOnly([{ name: "RAKI", bottle_price: "40" } as any, { name: "Rakı", bottle_price: 41 } as any, { name: "Rakı", bottle_price: 41 } as any], [{ name: "rakı", bottle_price: 40 }]);
    expect(add).toEqual([{ name: "Rakı", bottle_price: 41 }]);
    expect(same).toBe(2);
  });
});

describe("ScanParserService.parsePagesWithWarnings", () => {
  async function pdf(pages: number): Promise<string> {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) doc.addPage([200 + i, 200]);
    return Buffer.from(await doc.save()).toString("base64");
  }

  it("sends the reader a copy holding only the asked pages; a range outside the file reads nothing", async () => {
    const parser = new ScanParserService({ get: () => "k" } as any, {} as any, {} as any);
    const sent: string[] = [];
    jest.spyOn(parser, "parseWithWarnings").mockImplementation(async (b64: string) => (sent.push(b64), { items: [], warnings: [] }));
    const file = await pdf(5);
    await parser.parsePagesWithWarnings(file, { first: 2, last: 3 }, HOUSE);
    const copy = await PDFDocument.load(Buffer.from(sent[0], "base64"));
    expect(copy.getPages().map((p) => p.getWidth())).toEqual([201, 202]);
    await expect(parser.parsePagesWithWarnings(file, { first: 5, last: 6 })).resolves.toBeNull();
    await expect(parser.parsePagesWithWarnings(Buffer.from("not a pdf").toString("base64"), { first: 1, last: 1 })).resolves.toBeNull();
    expect(sent).toHaveLength(1);
  });
});

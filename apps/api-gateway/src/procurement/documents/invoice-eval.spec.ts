import { readFileSync } from "fs";
import { join } from "path";
import { ConfigService } from "@nestjs/config";
import { DocumentExtractorService } from "./document-extractor.service";
import { describeGoods } from "./line-matcher";

/**
 * The labelled cases of datasets/invoice_eval, one test each, so a change to
 * the reader that breaks one fails here. The same cases print as a score with
 * `node scripts/invoice_eval/run.cjs`. The replies are hand-written: this holds
 * what the gateway does with a reply, not how well a model reads.
 */
const root = join(__dirname, "../../../../..");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { grade } = require(join(root, "scripts/invoice_eval/grade.cjs"));
const { cases } = JSON.parse(readFileSync(join(root, "datasets/invoice_eval/cases.json"), "utf8")) as {
  cases: Array<{ id: string; about: string; reply: unknown; secondReply?: unknown; expected: Record<string, unknown> }>;
};
const PNG = Buffer.from("89504e470d0a1a0a00000000", "hex").toString("base64");

function reader(replies: unknown[]) {
  const call = jest.fn();
  for (const r of replies)
    call.mockResolvedValueOnce({
      stop_reason: "end_turn",
      content: [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r) }],
    });
  call.mockRejectedValue(new Error("no further reply"));
  const record = jest.fn();
  const svc = new DocumentExtractorService(
    { get: (k: string) => (k === "ANTHROPIC_API_KEY" ? "k" : undefined) } as unknown as ConfigService,
    { call } as never,
    { record } as never,
  );
  return { svc, call, record };
}

describe("the labelled papers", () => {
  it.each(cases.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
    const { svc } = reader([c.reply, ...(c.secondReply === undefined ? [] : [c.secondReply])]);
    const r = grade(c.expected, await svc.extract(PNG, "image/png", null));
    expect([...r.problems, ...r.fields.filter((f: { ok: boolean }) => !f.ok)]).toEqual([]);
  });
});

describe("the second look", () => {
  const line = { description: "Rakı", qty: 72, uom: "şişe", unitPrice: 100, lineTotal: 1200 };
  const first = { docType: "invoice", currency: "TRY", total: 1200, lines: [line] };

  it("asks about the failing line only, and never says what was read or what would fit", async () => {
    const { svc, call } = reader([
      { ...first, total: 1400, lines: [line, { description: "Şalgam", qty: 10, uom: "adet", unitPrice: 20, lineTotal: 200 }] },
      { lines: [], document: {} },
    ]);
    await svc.extract(PNG, "image/png", "house-1");
    expect(call).toHaveBeenCalledTimes(2);
    const opts = call.mock.calls[1][0];
    const [file, question] = opts.body.messages[0].content;
    expect(file).toEqual(call.mock.calls[0][0].body.messages[0].content[0]);
    expect(question.text).toContain("Rakı");
    expect(question.text).not.toContain("Şalgam");
    expect(question.text).not.toMatch(/72|1200|1400|\b12\b/);
    expect(opts.nf).toMatchObject({ restaurantId: "house-1", choice: "second_read" });
  });

  it("does not happen when the paper holds together, or is not a bill", async () => {
    const fine = reader([{ ...first, lines: [{ ...line, qty: 12 }] }]);
    await fine.svc.extract(PNG, "image/png", null);
    expect(fine.call).toHaveBeenCalledTimes(1);
    const slip = reader([{ ...first, docType: "packing_slip" }]);
    await slip.svc.extract(PNG, "image/png", null);
    expect(slip.call).toHaveBeenCalledTimes(1);
  });

  it("does not happen when most of the paper is wrong: that photo has to be taken again", async () => {
    const many = reader([{ ...first, total: 15600, lines: Array.from({ length: 13 }, () => line) }]);
    await many.svc.extract(PNG, "image/png", null);
    expect(many.call).toHaveBeenCalledTimes(1);
  });

  it("puts the text of the second reading beside its figure, and says what the first had", async () => {
    const { svc } = reader([
      { ...first, lines: [{ ...line, printed: { qty: "72,000", unitPrice: "100,00" } }] },
      { lines: [{ lineNo: 1, qty: 12, unitPrice: 100, lineTotal: 1200, printed: { qty: "12,000" } }] },
    ]);
    const doc = await svc.extract(PNG, "image/png", null);
    expect(doc.lines[0].printed).toEqual({ qty: "12,000", unitPrice: "100,00" });
    expect(doc.warnings.join(" ")).toContain('The first reading had it printed as "72,000"');
  });

  it("keeps no text that shows another number than the figure", async () => {
    const { svc } = reader([
      { ...first, lines: [{ ...line, printed: { qty: "72" } }] },
      { lines: [{ lineNo: 1, qty: 12, unitPrice: 100, lineTotal: 1200, printed: { qty: "72" } }] },
    ]);
    expect((await svc.extract(PNG, "image/png", null)).lines[0].printed).toBeUndefined();
  });

  it.each([
    [100_000, 2, 30_000],
    [20_000, 2, 45_000],
    [125_000, 1, null],
  ])("after a first read of %i ms: %i calls, and the second waits %s ms", async (took, calls, timeoutMs) => {
    const { svc, call } = reader([first, { lines: [] }]);
    const t0 = 1_800_000_000_000;
    let now = t0;
    const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    const answer = call.getMockImplementation();
    call.mockReset();
    call.mockImplementationOnce(async () => {
      now = t0 + took;
      return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(first) }] };
    });
    call.mockImplementation(answer ?? (async () => ({ content: [] })));
    try {
      await svc.extract(PNG, "image/png", null);
    } finally {
      clock.mockRestore();
    }
    expect(call).toHaveBeenCalledTimes(calls);
    if (timeoutMs !== null) expect(call.mock.calls[1][0]).toMatchObject({ timeoutMs, retry: false });
  });

  it("a corrected paper still waits for a person", async () => {
    const { svc } = reader([first, { lines: [{ lineNo: 1, qty: 12, unitPrice: 100, lineTotal: 1200 }] }]);
    const doc = await svc.extract(PNG, "image/png", null);
    expect(doc.lines[0].qty).toBe(12);
    expect(doc.warnings).not.toEqual([]);
    expect(doc.confidence).toBeLessThan(0.8);
  });
});

describe("a description as the catalogue spells it", () => {
  it.each([
    ["Öküzgözü 0,75 L", 750],
    ["Rakı 70cl", 700],
    ["Vodka 1.75L", 1750],
    ["Magnum 1,5 LT", 1500],
    ["Barolo 750ml", 750],
    ["2022 L'Ermite", null],
  ])("%s is %s ml", (text, ml) => expect(describeGoods(text).formatMl).toBe(ml));
  it("folds accents instead of dropping the letters", () => {
    expect(describeGoods("Öküzgözü Şirince").tokens).toEqual(describeGoods("OKUZGOZU SIRINCE").tokens);
  });
});

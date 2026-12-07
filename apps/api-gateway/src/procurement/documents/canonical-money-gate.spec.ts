import {
  ALL_SYNTHETIC_DOCUMENTS,
  TR_WINE_INVOICE,
} from "../canonical/__fixtures__/synthetic-documents";
import { runInvariants } from "../canonical/canonical-invariants";
import type { CanonicalDocument, FieldEnvelope } from "../canonical/canonical-types";
import { CORRECTABLE_PATHS } from "../canonical/correctable-paths";
import type { CorrectionLogEntry } from "../canonical/document-correction.service";
import {
  AMOUNT_CORRECTION_TEMPLATES,
  VERDICTS_WITHOUT_AMOUNTS,
  WITHHELD_VERDICT_SENTENCE,
  withholdCanonicalAmounts,
  withholdCorrectionAmounts,
  withholdSpineDocumentAmounts,
} from "./document-money-gate";

/**
 * B4 merge-train verify 3 (2026-12-05): `GET :id/canonical` sent staff every
 * price, tax and total on a paper. These run the cut over the synthetic corpus
 * WITH its invariants run, so every money path the real builder fills is
 * exercised, not a hand-picked few.
 */

const withVerdicts = (doc: CanonicalDocument): CanonicalDocument => ({
  ...doc,
  layer3: {
    ...doc.layer3,
    lines: doc.layer1.lines.map((_, i) => ({
      lineIndex: i,
      ordered: 12,
      shipped: 12,
      received: 11,
      billed: 12,
      verdict: "short_ship",
      reason: "short",
      moneyAtRisk: 180,
    })),
    tieOutDeltaCents: 4347,
    verdicts: runInvariants(doc),
  },
});

const CORPUS = ALL_SYNTHETIC_DOCUMENTS.map(withVerdicts);

const blank = (env: FieldEnvelope<unknown> | undefined) => {
  if (env === undefined) return;
  expect(env.value).toBeNull();
  expect(env).not.toHaveProperty("as_printed");
};

describe("withholdCanonicalAmounts", () => {
  it.each(CORPUS.map((d) => [d.documentId, d] as const))(
    "%s: every amount is blanked, with its glyphs",
    (_id, doc) => {
      const cut = withholdCanonicalAmounts(doc);
      for (const l of cut.layer1.lines) {
        blank(l.netPrice);
        blank(l.netAmount);
        for (const ac of l.allowancesCharges) [ac.amount, ac.baseAmount, ac.percentage].forEach(blank);
      }
      for (const ac of cut.layer1.allowancesCharges) [ac.amount, ac.baseAmount, ac.percentage].forEach(blank);
      Object.values(cut.layer1.totals).forEach(blank);
      for (const v of cut.layer1.vatBreakdown) [v.taxableAmount, v.taxAmount].forEach(blank);
      for (const l of cut.layer3.lines) expect(l.moneyAtRisk).toBeNull();
      expect(cut.layer3.tieOutDeltaCents).toBeNull();
      for (const v of cut.layer3.verdicts) {
        if (VERDICTS_WITHOUT_AMOUNTS.has(v.id)) continue;
        expect(v.explanation).toBe(WITHHELD_VERDICT_SENTENCE);
        expect(v.expected).toBeNull();
        expect(v.found).toBeNull();
      }
    },
  );

  it("keeps what the door counts by: quantities, units, names, basis, layer 2, the tie-out yes/no", () => {
    const doc = withVerdicts(TR_WINE_INVOICE);
    const cut = withholdCanonicalAmounts(doc);
    doc.layer1.lines.forEach((l, i) => {
      const c = cut.layer1.lines[i];
      for (const k of ["lineId", "description", "quantity", "unit", "priceBaseQuantity", "priceBaseUnit", "vatRate", "vatCategory"] as const)
        expect(c[k]).toEqual(l[k]);
    });
    expect(cut.layer1.seller).toEqual(doc.layer1.seller);
    expect(cut.layer1.currency).toEqual(doc.layer1.currency);
    expect(cut.layer1.vatBreakdown.map((v) => v.rate)).toEqual(doc.layer1.vatBreakdown.map((v) => v.rate));
    expect(cut.layer2).toEqual(doc.layer2);
    expect(cut.layer3.tiesOut).toBe(doc.layer3.tiesOut);
    expect(cut.layer3.lines.map((l) => l.received)).toEqual([11, 11]);
    // The allowlisted verdicts come through whole.
    const kept = doc.layer3.verdicts.filter((v) => VERDICTS_WITHOUT_AMOUNTS.has(v.id));
    expect(kept.length).toBeGreaterThan(0);
    expect(cut.layer3.verdicts.filter((v) => VERDICTS_WITHOUT_AMOUNTS.has(v.id))).toEqual(kept);
  });

  it("no printed figure of the paper survives anywhere in the cut", () => {
    const doc = withVerdicts(TR_WINE_INVOICE);
    const glyphs = new Set<string>();
    const walk = (o: unknown) => {
      if (!o || typeof o !== "object") return;
      const env = o as FieldEnvelope<unknown>;
      if (typeof env.value === "number" && typeof env.as_printed === "string" && /[.,]\d\d$/.test(env.as_printed))
        glyphs.add(env.as_printed);
      Object.values(o).forEach(walk);
    };
    walk(doc.layer1.totals);
    walk(doc.layer1.lines.map((l) => ({ p: l.netPrice, a: l.netAmount })));
    expect(glyphs.size).toBeGreaterThan(0);
    const out = JSON.stringify(withholdCanonicalAmounts(doc));
    for (const g of glyphs) expect(out).not.toContain(JSON.stringify(g));
  });

  it("does not touch the object it was given", () => {
    const doc = withVerdicts(TR_WINE_INVOICE);
    const before = JSON.stringify(doc);
    withholdCanonicalAmounts(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("holds a partial object without throwing (a schema-lagged read)", () => {
    const partial = {
      documentId: "d",
      layer1: { lines: [] },
      layer2: { providerId: null, vendorResolution: null, lines: [] },
      layer3: { lines: [], tiesOut: null, tieOutDeltaCents: 12, verdicts: [] },
    } as unknown as CanonicalDocument;
    const cut = withholdCanonicalAmounts(partial);
    expect(cut.layer1).toEqual({ lines: [] });
    expect(cut.layer3.tieOutDeltaCents).toBeNull();
  });
});

describe("withholdCorrectionAmounts", () => {
  const env = (value: unknown): FieldEnvelope<unknown> => ({
    value,
    source: "human_corrected",
    confidence: null,
    as_printed: String(value),
    revision: 2,
  });
  const entry = (path: string): CorrectionLogEntry => ({
    revision: 2,
    kind: "correction",
    path,
    label: path,
    before: env(240),
    after: env(180),
    reason: "the paper says so",
    correctedBy: null,
    correctedByName: null,
    correctedAt: "2026-12-05T10:00:00Z",
  });

  it.each(["lines[0].netPrice", "lines[3].netAmount", "totals.taxAmount", "totals.taxInclusiveAmount", "nope[1].x"])(
    "%s loses its values and keeps its reason",
    (path) => {
      const out = withholdCorrectionAmounts(entry(path));
      expect(out.before?.value).toBeNull();
      expect(out.after?.value).toBeNull();
      expect(out.before).not.toHaveProperty("as_printed");
      expect(out.reason).toBe("the paper says so");
    },
  );

  it.each(["lines[0].quantity", "lines[2].description", "documentNumber"])("%s is not an amount and stays", (path) => {
    const e = entry(path);
    expect(withholdCorrectionAmounts(e)).toBe(e);
  });

  /**
   * THE GUARD ON THE LIST. Every NUMBER-typed correctable path is either an
   * amount or named here as not one. A number path added to
   * `correctable-paths.ts` fails this until somebody says which it is.
   */
  it("classifies every number-typed correctable path", () => {
    const NOT_AMOUNTS = new Set([
      "lines[].quantity",
      "lines[].priceBaseQuantity",
      "lines[].vintage",
      "lines[].formatMl",
      "lines[].freeGoodsQty",
    ]);
    const numbers = Object.entries(CORRECTABLE_PATHS)
      .filter(([, p]) => p.type === "number")
      .map(([k]) => k);
    for (const k of numbers) expect([k, AMOUNT_CORRECTION_TEMPLATES.has(k) || NOT_AMOUNTS.has(k)]).toEqual([k, true]);
    for (const k of AMOUNT_CORRECTION_TEMPLATES) expect(CORRECTABLE_PATHS).toHaveProperty([k]);
  });
});

describe("withholdSpineDocumentAmounts", () => {
  it("omits the total and keeps the rest", () => {
    const row = { documentId: "a", total: 170.4, currency: "TRY", docNumber: "SYN-1" };
    expect(withholdSpineDocumentAmounts(row)).toEqual({ documentId: "a", currency: "TRY", docNumber: "SYN-1" });
  });
});

/**
 * r111 reports-r111-7: "Show the working" on Figures of record prints these sentences as the server
 * writes them. They say the house's words, never a table or column name, and keep what they state:
 * the 365 days of delivered orders, the 90 days of movement, the rule that a blank is not a zero.
 * A scan over the prose literals of the file pins the rest (the #2597 pattern); no display
 * translator is involved.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { AnalyticsService } from "./analytics.service";
import { costBasisSentence, COST_BASIS_LABEL } from "./inventory-cost";
import { tillFigures } from "./cost-of-goods";

const SNAKE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/;

function svc(stock: any[], orders: any[], moved: any[]) {
  const s: any = new AnalyticsService({} as any);
  s.loadInventory = async () => stock;
  s.loadDeliveredOrders = async () => orders;
  s.loadConsumption = async () => moved;
  return s as AnalyticsService;
}

const bottle = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Wine ${id}`,
  masterWineId: `M-${id}`,
  qty: 6,
  unitPrice: 50,
  inventoryValue: 120,
  costBasis: "recorded",
  ...over,
});

describe("Figures of record says its working in the house's words (r111-7)", () => {
  it("[REVERT-FAILS] names no table, column or payload field, and keeps its rules", async () => {
    const out: any = await svc([bottle("a"), bottle("b")], [{ cost: 400 }, { cost: 300 }], [
      { inventoryId: "a", masterWineId: "M-a", qty: 2, servings: 2, volumeMl: 1500, how: "bottles" },
    ]).getFinancialSummary("r1");
    // Merge train car 1: on integ/reports-2026-11-28 the cost of goods is what the till
    // sold (ADR 0298), and the delivered orders and the shelf valuation keep their own
    // names (`deliveredPurchases`, `shelfValueAtMenuPrice`). The rules this spec pins
    // moved with those sentences; the cost-rule line is the till's, withheld here
    // because no role gate is passed.
    for (const k of ["cogs", "revenue", "deliveredPurchases", "shelfValueAtMenuPrice", "inventoryValue", "deadStock", "costDerived"]) {
      expect(out.basis[k]).not.toMatch(SNAKE);
    }
    expect(out.basis.deliveredPurchases).toContain("Delivered orders over the last 365 days — 2 orders summed");
    expect(out.basis.deadStock).toContain("nothing poured or sold in 90 days");
    expect(out.basis.deadStock).toContain("left blank when the house records no pouring or sales at all");
    expect(out.basis.costDerived).not.toMatch(/\b[a-z]+[A-Z][A-Za-z]*\b/);
  });

  it("[REVERT-FAILS] the owner's working for the till's ratios names no payload field and no ADR (B1 audit)", () => {
    // The no-gate case above is the withheld path. An owner or a manager is shown
    // tillFigures' own sentence (analytics.service passes it on as basis.costDerived).
    const CAMEL = /\b[a-z]+[A-Z][A-Za-z]*\b/;
    const stocks = [
      null,
      { value: 1000, goodsOnHand: 4, goodsOnTill: 2, uncostedOnTill: 1, idleOnTill: 1, idleOnTillValue: 400, goodsOffTill: 2, offTillValue: 150 },
    ];
    for (const tillStock of stocks) {
      const t = tillFigures({ sales: null, cost: null, tillStock: tillStock as any, labor: 0, now: new Date("2026-11-28T12:00:00Z"), windowDays: 30 });
      const said = t.basis.costDerived;
      expect(said).not.toMatch(CAMEL);
      expect(said).not.toMatch(SNAKE);
      expect(said).not.toMatch(/\bADR\s*\d{3,4}\b/);
      expect(said).not.toMatch(/\bnull\b/);
      // The rules it states are kept.
      expect(said).toContain("left blank under 28 days");
      expect(said).toContain("unless every one of them on hand carries a recorded cost");
      expect(said).toContain("feed no ratio");
    }
  });

  it("[REVERT-FAILS] a window with no delivered order says blank-not-zero without a table name", async () => {
    const out: any = await svc([], [], []).getFinancialSummary("r1");
    expect(out.deliveredPurchases).toBeNull();
    expect(out.basis.deliveredPurchases).not.toMatch(SNAKE);
    expect(out.basis.deliveredPurchases).toContain("a zero would claim the first");
    expect(out.basis.shelfValueAtMenuPrice).not.toMatch(SNAKE);
    expect(out.basis.shelfValueAtMenuPrice).toContain("no inventory row was returned");
  });

  it("[REVERT-FAILS] no sentence the analytics services write names a table or column", () => {
    const FILES = ["analytics.service.ts", "advanced-analytics.service.ts"];
    const prose = (file: string) => {
      const src = readFileSync(resolve(__dirname, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[\s;,(){}])\/\/[^\n]*/g, "$1");
      const lits: string[] = src.match(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
      // A sentence has a space and a letter pair after it; a column list ("id, wine_name, …") is a query.
      return lits
        .map((l) => l.replace(/\$\{[^{}]*\}/g, "${}"))
        .filter((l) => /\s/.test(l.slice(1, -1)) && /(basis|—|rather|left blank|because)/.test(l));
    };
    const named = FILES.flatMap((f) => prose(f).filter((l) => SNAKE.test(l)).map((l) => `${f}: ${l.slice(0, 90)}`));
    // Log lines and thrown messages are for the operator, not the page; they are listed, not hidden.
    expect(named.filter((n) => !/logger|refused — this lens/.test(n))).toEqual([]);
    expect(prose("analytics.service.ts").length).toBeGreaterThan(5);
  });

  // r112-7: the scan above cannot see through a `${...}` hole, so costBasisSentence (the label it
  // interpolates) printed "restaurant_inventory.last_purchase_price (9)" and the prose carried
  // "(ADR 0051)". A table.column token or an ADR number is the house's words nowhere.
  const TABLE_COLUMN = /\b[a-z][a-z0-9]*_[a-z0-9_]*\.[a-z][a-z0-9_]*\b|\b[a-z][a-z0-9]*\.[a-z0-9]+_[a-z0-9_]+\b/;
  const ADR = /\bADR\s*\d{3,4}\b/;

  it("[REVERT-FAILS] the cost basis sentence names no column and no ADR for any mix of rows", () => {
    const cov = (byBasis: any, unpriced: number, total: number) =>
      ({ byBasis, unpriced, total, complete: unpriced === 0 }) as any;
    const sentences = [
      costBasisSentence(cov({ invoice_lot_wac: 2, invoice_lot_wac_partial: 1, last_purchase_price: 9, unknown: 3 }, 3, 15)),
      costBasisSentence(cov({ invoice_lot_wac: 4, invoice_lot_wac_partial: 0, last_purchase_price: 0, unknown: 0 }, 0, 4)),
      ...Object.values(COST_BASIS_LABEL),
    ];
    for (const t of sentences) {
      expect(t).not.toMatch(TABLE_COLUMN);
      expect(t).not.toMatch(ADR);
    }
    expect(sentences[0]).toContain("the last price paid (9)");
  });

  it("[REVERT-FAILS] no sentence either analytics service writes carries an ADR number", () => {
    const hits = ["analytics.service.ts", "advanced-analytics.service.ts"].flatMap((f) => {
      const src = readFileSync(resolve(__dirname, f), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[\s;,(){}])\/\/[^\n]*/g, "$1");
      const lits: string[] = src.match(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
      return lits.filter((l) => ADR.test(l) || TABLE_COLUMN.test(l.replace(/\$\{[^{}]*\}/g, "")) && /\s—\s|basis/.test(l)).map((l) => `${f}: ${l.slice(0, 80)}`);
    });
    expect(hits).toEqual([]);
  });

  // r113-8: the scan above reads a template literal with its `${...}` holes blanked, so a sentence
  // carried in a string INSIDE a hole ("unitCost and marginPerBottle are null (ADR 0051)") was never
  // looked at, and a camelCase field name has no underscore for TABLE_COLUMN to catch. Both gaps
  // are closed here: nested literals are read, and a field name or response path is a hit.
  const FIELD_NAME = /\b[a-z]+[A-Z][A-Za-z]*\b|\w\[\]\.\w|\b(?:counts|medians)\.\w/;
  // Reads every string and template literal, nested ones too, and returns the prose of each with
  // its holes blanked. A regex cannot do this: a backtick inside a hole ends the outer match.
  const proseOf = (src: string): string[] => {
    const out: string[] = [];
    const code = (i: number, stopAtBrace: boolean): number => {
      let depth = 0;
      while (i < src.length) {
        const c = src[i];
        if (c === '"' || c === "'") {
          let j = i + 1;
          while (j < src.length && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
          if (c === '"') out.push(src.slice(i, j + 1));
          i = j + 1;
        } else if (c === "`") i = template(i);
        else if (c === "{") (depth++, i++);
        else if (c === "}") {
          if (stopAtBrace && depth === 0) return i + 1;
          depth--;
          i++;
        } else i++;
      }
      return i;
    };
    const template = (i: number): number => {
      let prose = "`";
      i++;
      while (i < src.length && src[i] !== "`") {
        if (src[i] === "\\") (prose += src.slice(i, i + 2), (i += 2));
        else if (src[i] === "$" && src[i + 1] === "{") i = code(i + 2, true);
        else prose += src[i++];
      }
      out.push(prose + "`");
      return i + 1;
    };
    code(0, false);
    return out;
  };

  it("[REVERT-FAILS] the nested-literal reader sees a sentence inside a template hole", () => {
    const lit = '`${label}${x == null ? " \u2014 unitCost and marginPerBottle are null (ADR 0051)" : ""}`';
    const seen = proseOf(lit).join("|");
    expect(proseOf("`a ${b ? `c ${d}` : \"e\"} f`")).toEqual(["`c `", '"e"', "`a  f`"]);
    expect(seen).toMatch(FIELD_NAME);
    expect(seen).toMatch(ADR);
    expect("a plain sentence about the last price paid").not.toMatch(FIELD_NAME);
  });

  it("[REVERT-FAILS] no sentence either analytics service writes names a field or a response path", () => {
    const hits = ["analytics.service.ts", "advanced-analytics.service.ts"].flatMap((f) => {
      const src = readFileSync(resolve(__dirname, f), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[\s;,(){}])\/\/[^\n]*/g, "$1");
      return proseOf(src)
        .filter((t) => /\s/.test(t.slice(1, -1)) && (FIELD_NAME.test(t) || ADR.test(t)))
        .map((t) => `${f}: ${t.slice(0, 90)}`);
    });
    expect(hits).toEqual([]);
  });
});

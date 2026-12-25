import { inflateRawSync } from "zlib";
import { cellMoneyMark, excelFormatMark, headerMoneyMark, oneMoneyOf } from "../../../menus/parsers/price-mark";
import { readRecords } from "../../../menus/parsers/csv-parser.service";
import { normalizeUom, toBottles } from "../document-types";
import { looksLikeZip } from "../efatura";
import { checkSentence, lineArithmeticChecks } from "../field-checks";
import { applyTieOut, CurrencySeen, LineKind, ParsedDocument, ParsedLine } from "../parsed-document";
import { DecimalMark, decimalMarkOf, readDay, readNumber } from "../printed-number";

/**
 * A supplier's own spreadsheet (.csv or .xlsx) read by its column names, with
 * no model. The figures are already typed there, so asking a model to read them
 * could only add mistakes.
 *
 * Nothing is guessed: a sheet whose columns are not known, or are known twice,
 * comes back as text for the model (`unknown_columns`), and a figure with two
 * honest readings is left empty and said.
 */
export type SheetRead =
  | { kind: "not_a_sheet" }
  | { kind: "refused"; reason: string }
  | { kind: "read"; doc: ParsedDocument }
  | { kind: "unknown_columns"; text: string };

/** `n` when the file stores a number; `mark` is the money its number format shows. */
interface Cell {
  text: string;
  n?: number;
  mark?: string | null;
}
interface Table {
  name: string | null;
  rows: Array<{ row: number; cells: Cell[] }>;
  /** Where decimals in a text cell with two readings lean, when the sheet itself does not say. */
  lean: DecimalMark | null;
  warnings: string[];
}

const MAX_ROWS = 5000;
const MAX_COLUMNS = 200;
const MAX_UNPACKED_BYTES = 40 * 1024 * 1024;
/** Rows a workbook may carry in all its sheets' files, formatted empty ones included. */
const MAX_STORED_ROWS = 100_000;
/** Line breaks in a text file, so ten million empty lines are never turned into rows. */
const MAX_TEXT_LINES = 50_000;
const TOO_MANY_ROWS = `This spreadsheet has more than ${MAX_ROWS} rows, which is the most read at once. Split it into smaller files and send each one.`;
/** A title block above the table is at most this deep. */
const HEADER_DEPTH = 40;

const COLUMNS = {
  description:
    "urun|urun adi|urun ismi|urun aciklamasi|malzeme|malzeme adi|malzeme aciklamasi|mal hizmet|mal hizmet cinsi|stok adi|aciklama|cins|cinsi|description|item description|product description|product|product name|item|item name|name|wine|wine name|ad|adi|isim",
  vendorSku:
    "urun kodu|urun no|stok kodu|stok no|malzeme kodu|malzeme no|kod|kodu|sku|vendor sku|supplier sku|item code|item no|item number|product code|product no|product number|supplier code|code",
  vintage: "vintage|year|yil|rekolte|hasat yili",
  size: "size|bottle size|format|volume|hacim|sise hacmi|sise boyu|ebat|litraj|ml|cl",
  qty: "miktar|miktari|adet|adedi|siparis miktari|sevk miktari|quantity|qty|quantity shipped|qty shipped|shipped qty|quantity ordered|qty ordered|order qty|ordered|shipped",
  uom: "birim|birimi|olcu birimi|unit|uom|unit of measure",
  // Not "koli adedi": it is as often how many cases as how many in one.
  packSize: "koli ici|koli ici adet|koli ici adedi|kasa ici|kasa ici adet|pack|pack size|case size|case pack|units per case|bottles per case|btl per case",
  unitPrice:
    "fiyat|fiyati|birim fiyat|birim fiyati|net fiyat|net birim fiyat|liste fiyati|satis fiyati|kdv haric fiyat|kdv haric birim fiyat|price|unit price|net price|list price|unit cost|cost",
  lineTotal:
    "tutar|tutari|satir tutari|net tutar|toplam|toplam tutar|toplam fiyat|satir toplami|mal hizmet tutari|total|line total|amount|line amount|net amount|extended|extended price|ext price|extension",
  discountPercent: "iskonto orani|indirim orani|discount rate|discount percent",
  allowance: "iskonto tutari|indirim tutari|discount amount",
  vatRate: "kdv orani|vat rate|vat percent|tax rate|tax percent",
  currency: "para birimi|doviz|doviz cinsi|currency",
  docNumber: "fatura no|fatura numarasi|belge no|invoice no|invoice number|invoice",
  docDate: "fatura tarihi|belge tarihi|invoice date|document date",
} as const;
type Column = keyof typeof COLUMNS;

const COLUMN_OF = new Map<string, Column>(
  (Object.entries(COLUMNS) as Array<[Column, string]>).flatMap(([col, names]) =>
    names.split("|").map((n) => [n, col] as const),
  ),
);

const fold = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .replace(/%/g, " yuzde ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** A header without the money or the size unit it adds: "Birim Fiyat (TL)" is "birim fiyat". */
function columnOf(header: string): Column | null {
  const key = fold(header);
  const bare = key.replace(/\b(?:tl|try|usd|eur|euro|gbp)\b/g, " ").replace(/\s+/g, " ").trim();
  const hit = COLUMN_OF.get(key) ?? COLUMN_OF.get(bare);
  if (hit) return hit;
  // "KDV %", "İskonto %", "% İskonto", "Disc %".
  if (/\byuzde\b/.test(key)) {
    const of = key.replace(/\byuzde\b/g, "").trim();
    if (/^(?:kdv|vat|tax)$/.test(of)) return "vatRate";
    if (/^(?:iskonto|isk|indirim|discount|disc)$/.test(of)) return "discountPercent";
  }
  const sized = /^(size|hacim|volume|sise|bottle size|sise hacmi|format) (?:ml|cl)$/.exec(key);
  return sized ? "size" : null;
}

/** Two columns for one of these are two different figures; for a name, the first is used and the other is said. */
const ONE_ONLY: ReadonlySet<Column> = new Set(["qty", "unitPrice", "lineTotal", "packSize", "currency"]);

/** Columns that change what the money or the count means: a sheet that has one we cannot place is not ours to read. */
const UNSAFE_HEADER = /\b(?:iskonto|indirim|discount|rebate|bonus|mal fazlasi|bedelsiz|free goods|kdv dahil|kdv ?li|incl\w*)\b/;
/** A price under a name we do not know. With no price column beside it, the sheet would be filed with no prices. */
const PRICE_WORD = /\b(?:fiyat\w*|price\w*|cost)\b/;

const FIGURES = ["qty", "unitPrice", "lineTotal"] as const;

interface Header {
  at: number;
  map: Map<Column, number>;
  headers: string[];
}

function headerOf(t: Table): Header | null {
  for (let i = 0; i < Math.min(t.rows.length, HEADER_DEPTH); i++) {
    const headers = t.rows[i].cells.map((c) => (c.n === undefined ? c.text.trim() : ""));
    const map = new Map<Column, number>();
    let twice = false;
    headers.forEach((h, at) => {
      const col = h ? columnOf(h) : null;
      if (!col) return;
      if (map.has(col)) twice ||= ONE_ONLY.has(col);
      else map.set(col, at);
    });
    const names = map.has("description") || map.has("vendorSku");
    const figures = map.has("unitPrice") || map.has("lineTotal") || map.has("qty");
    if (!names || !figures) continue;
    const placed = new Set(map.values());
    const unsafe = headers.some(
      (h, at) => h && !placed.has(at) && (UNSAFE_HEADER.test(fold(h)) || (!map.has("unitPrice") && PRICE_WORD.test(fold(h)))),
    );
    // One name over two columns ("Fiyat" merged over "Koli" and "Şişe"): which one it means is not known.
    const shared = FIGURES.some((col) => {
      const under = map.get(col);
      if (under === undefined || headers[under + 1]) return false;
      const has = (cells: Cell[], at: number | undefined) => at !== undefined && /\d/.test(cells[at]?.text ?? "");
      return t.rows
        .slice(i + 1)
        .some(({ cells }) => has(cells, under) && has(cells, under + 1) && !totalsRow(labelOf(cells)));
    });
    return twice || unsafe || shared ? null : { at: i, map, headers };
  }
  return null;
}

export async function readSupplierSheet(
  bytes: Buffer,
  filename: string | null | undefined,
  mimeType: string | null | undefined,
): Promise<SheetRead> {
  const name = (filename ?? "").toLowerCase();
  const mime = (mimeType ?? "").toLowerCase();
  let tables: Table[];
  if (looksLikeZip(bytes)) {
    // By what is inside: programs save this format under .xls and .csv too.
    const inside = bytes.includes("xl/workbook.xml", 0, "latin1");
    if (!inside && !/\.xls[xm]$/.test(name) && !mime.includes("spreadsheetml")) return { kind: "not_a_sheet" };
    const opened = await workbookTables(bytes);
    if (typeof opened === "string") return { kind: "refused", reason: opened };
    tables = opened;
  } else {
    if (!/\.(?:csv|tsv)$/.test(name) && !/\b(?:csv|tab-separated-values)\b/.test(mime)) return { kind: "not_a_sheet" };
    // A photo, a PDF or an old workbook under a .csv name is not text.
    if (bytes.subarray(0, 2048).includes(0) && !isUtf16(bytes)) return { kind: "not_a_sheet" };
    if (/^%PDF-/.test(bytes.subarray(0, 5).toString("latin1"))) return { kind: "not_a_sheet" };
    const text = decode(bytes);
    if (text.trimStart().startsWith("<")) return { kind: "not_a_sheet" };
    if ((text.match(/\r\n?|\n/g)?.length ?? 0) > MAX_TEXT_LINES) return { kind: "refused", reason: TOO_MANY_ROWS };
    const byDelimiter = textTables(text);
    tables = [byDelimiter.find((t) => headerOf(t)) ?? byDelimiter[0]];
  }

  tables = tables.filter((t) => t.rows.length > 0);
  if (!tables.length) return { kind: "refused", reason: "This spreadsheet is empty, so there was nothing to read." };
  const known = tables.filter((t) => headerOf(t));
  if (!known.length) return { kind: "unknown_columns", text: asText(tables) };
  const table = known[0];
  if (table.rows.length > MAX_ROWS) return { kind: "refused", reason: TOO_MANY_ROWS };
  return linesOf(table, headerOf(table) as Header, tables.filter((t) => t !== table).map((t) => t.name ?? ""));
}

function linesOf(t: Table, { at, map, headers }: Header, otherSheets: string[]): SheetRead {
  const warnings = [...t.warnings];
  const checks: NonNullable<ParsedDocument["fieldChecks"]> = [];
  // The column names printed again at the top of each page are not goods.
  const again = (cells: Cell[]) =>
    [...map.values()].filter((i) => cells[i]?.text.trim()).length > 1 &&
    [...map.values()].every((i) => !cells[i]?.text.trim() || fold(cells[i].text) === fold(headers[i]));
  const body = t.rows.slice(at + 1).filter((r) => r.cells.some((c) => c.text.trim()) && !again(r.cells));
  const cell = (r: { cells: Cell[] }, col: Column): Cell | null => {
    const i = map.get(col);
    const c = i === undefined ? undefined : r.cells[i];
    return c && c.text.trim() ? c : null;
  };
  const texts = (cols: Column[]) =>
    body.flatMap((r) => cols.map((c) => cell(r, c)).filter((c): c is Cell => !!c && c.n === undefined).map((c) => c.text));
  const moneyTexts = texts(["unitPrice", "lineTotal", "allowance"]);
  // Figures that disagree about the mark settle nothing, and neither does the separator then.
  const mark = decimalMarkOf(moneyTexts) ?? (moneyTexts.some((x) => decimalMarkOf([x])) ? null : t.lean);

  /** One figure, or null. A text with two readings the sheet does not settle is no figure. */
  const figure = (c: Cell | null): number | null => {
    if (!c) return null;
    if (c.n !== undefined) return c.n;
    const r = readNumber(c.text, mark);
    return r && r.other === null ? r.value : null;
  };

  const doc = {
    subtotal: null as number | null,
    total: null as number | null,
  };
  const taxes = new RateRows();
  const discounts = new RateRows();
  // A total is never read from the column that counts bottles or states a rate.
  const notMoney = new Set(
    (["vendorSku", "vintage", "size", "qty", "uom", "packSize", "discountPercent", "vatRate"] as const).map((c) => map.get(c)),
  );
  const money = new Map<string, string>();
  const seenMark = (mk: string | null | undefined, where: string) => {
    if (mk) money.set(oneMoneyOf(mk) ?? mk, money.get(oneMoneyOf(mk) ?? mk) ?? where);
  };
  for (const col of ["unitPrice", "lineTotal"] as const) {
    const i = map.get(col);
    if (i !== undefined) seenMark(headerMoneyMark(headers[i]) ?? headerWordMoney(headers[i]), `the "${headers[i]}" column`);
  }

  const lines: ParsedLine[] = [];
  const headings: string[] = [];
  const unplaced: string[] = [];
  let nameless = 0;
  let priced = 0;
  let marked = 0;
  for (const r of body) {
    const description = cell(r, "description")?.text.trim() ?? null;
    const vendorSku = cell(r, "vendorSku")?.text.trim() ?? null;
    const qtyCell = cell(r, "qty");
    const priceCell = cell(r, "unitPrice");
    const totalCell = cell(r, "lineTotal");
    const label = labelOf(r.cells);
    const row = totalsRow(label);
    if (row) {
      const last = r.cells.filter((c, i) => c.text !== label && !notMoney.has(i) && /\d/.test(c.text)).pop() ?? null;
      const value = figure(last);
      if (row.kind === "other") continue;
      if (last && value === null)
        checks.push({ lineNo: null, field: row.kind, why: `"${label.trim().slice(0, 40)}" is "${last.text.trim().slice(0, 40)}" in the sheet, which is not one number, so it was left empty.` });
      if (value === null) continue;
      if (row.kind === "tax") taxes.add(value, row);
      else if (row.kind === "discountTotal") discounts.add(Math.abs(value), row);
      else doc[row.kind] = value;
      seenMark(headerMoneyMark(label) ?? headerWordMoney(label) ?? last?.mark ?? cellMoneyMark(last?.text), "the totals rows");
      continue;
    }
    if (!qtyCell && figure(priceCell) === null && totalCell && TOTALS_WORD.test(fold(label))) {
      unplaced.push(label.trim());
      continue;
    }
    if (!qtyCell && !priceCell && !totalCell) {
      headings.push((description ?? vendorSku ?? r.cells.find((c) => c.text.trim())?.text ?? "").trim());
      continue;
    }
    if (!description && !vendorSku) {
      nameless += 1;
      continue;
    }

    const lineNo = lines.length + 1;
    const unread = (field: string, words: string, c: Cell | null, n: number | null) => {
      if (c && n === null)
        checks.push({ lineNo, field, why: `the ${words} is "${c.text.trim().slice(0, 40)}" in the sheet, which is not one number, so it was left empty.` });
      return n;
    };
    const qtyRead = unread("qty", "quantity", qtyCell, figure(qtyCell));
    if (!qtyCell && map.has("qty"))
      checks.push({ lineNo, field: "qty", why: "the quantity is blank in the sheet. It is filed as 0, which is a missing quantity and not a count of none." });
    const unitPrice = unread("unitPrice", "unit price", priceCell, figure(priceCell));
    const lineTotal = unread("lineTotal", "line total", totalCell, figure(totalCell));
    const said = cell(r, "currency")?.text.trim();
    if (priceCell || totalCell) {
      const marks = [priceCell, totalCell].map((c) => c && (c.mark ?? cellMoneyMark(c.text))).filter(Boolean);
      for (const mk of marks) seenMark(mk, "the price cells");
      priced += 1;
      if (marks.length || said) marked += 1;
    }
    if (said) seenMark(moneyWord(said), `the "${headers[map.get("currency") as number]}" column`);

    const uomText = cell(r, "uom")?.text.trim() ?? null;
    const uom = normalizeUom(uomText);
    if (uomText && !uom) warnings.push(`Line ${lineNo}: unrecognised unit "${uomText.slice(0, 40)}". The quantity was left unconverted.`);
    const packCell = cell(r, "packSize");
    const pack = figure(packCell);
    if (packCell && (pack === null || pack < 1 || !Number.isInteger(pack)))
      checks.push({ lineNo, field: "packSize", why: `the number in a case is "${packCell.text.trim().slice(0, 40)}" in the sheet, which is not one count, so it was taken as 1. Check it before this is counted.` });
    const packSize = pack !== null && pack >= 1 && Number.isInteger(pack) ? pack : 1;
    const vintage = figure(cell(r, "vintage"));
    const percent = percentOf(cell(r, "discountPercent"), figure);
    const percentCell = cell(r, "discountPercent");
    if (percentCell && (percent === null || percent < 0 || percent > 100))
      checks.push({ lineNo, field: "discountPercent", why: `the discount rate is "${percentCell.text.trim().slice(0, 40)}" in the sheet, which is not one rate, so it was left out.` });
    const rate = percentOf(cell(r, "vatRate"), figure);
    const allowance = unread("allowance", "discount", cell(r, "allowance"), figure(cell(r, "allowance")));
    const printed = Object.fromEntries(
      (
        [
          ["qty", qtyCell],
          ["unitPrice", priceCell],
          ["lineTotal", totalCell],
          ["uom", uomText && !uom ? cell(r, "uom") : null],
        ] as Array<[string, Cell | null]>
      )
        .filter(([, c]) => c && c.n === undefined)
        .map(([k, c]) => [k, (c as Cell).text.trim()]),
    );
    const qty = qtyRead ?? 0;
    lines.push({
      lineNo,
      vendorSku,
      description,
      vintage: vintage !== null && vintage >= 1900 && vintage <= new Date().getUTCFullYear() + 1 ? vintage : null,
      formatMl: sizeOf(cell(r, "size"), headers[map.get("size") ?? -1] ?? "", figure),
      qty,
      ...(qtyRead === null ? { unreadQty: true as const } : {}),
      uom: uom ?? "each",
      packSize,
      qtyBottles: toBottles(qty, uom ?? "each", packSize),
      freeGoodsQty: 0,
      unitPrice,
      priceBaseQty: null,
      priceBaseUom: null,
      lineTotal,
      allowance: allowance === null ? null : Math.abs(allowance),
      ...(percent !== null && percent > 0 && percent <= 100 ? { discountPercents: [percent] } : {}),
      deposit: null,
      lineKind: kindOf(description),
      ...(rate !== null && rate >= 0 && rate < 100 ? { vatRatePercent: rate } : {}),
      ...(Object.keys(printed).length ? { printed } : {}),
    });
  }

  if (!lines.length)
    return { kind: "refused", reason: "This spreadsheet has column names and no rows of goods under them, so there was nothing to read." };
  // "$" beside USD is one money, not two.
  for (const [sign, codes] of SIGN_OF) if ([...money.keys()].some((k) => codes.test(k))) money.delete(sign);
  if (money.size > 1)
    return {
      kind: "refused",
      reason: `This spreadsheet prices its rows in more than one currency (${[...money.keys()].join(", ")}). Split it by currency and send each part.`,
    };

  if (nameless) warnings.push(`${nameless} row${nameless === 1 ? " has" : "s have"} figures and no product name or code, and ${nameless === 1 ? "was" : "were"} left out.`);
  if (unplaced.length) warnings.push(`Totals rows not used: ${unplaced.slice(0, 6).map((h) => h.slice(0, 40)).join(", ")}.`);
  if (t.rows[at].cells.some((_, i) => !headers[i] && body.some((r) => r.cells[i]?.text.trim() && !totalsRow(labelOf(r.cells)))))
    warnings.push("A column with no name at its top was not used.");
  const unused = headers.filter((h, i) => h && ![...map.values()].includes(i));
  if (unused.length) warnings.push(`Columns not used: ${unused.slice(0, 12).map((h) => h.slice(0, 40)).join(", ")}.`);
  const above = t.rows.slice(0, at).map((r) => r.cells.map((c) => c.text.trim()).filter(Boolean).join(" ")).filter(Boolean);
  if (above.length) warnings.push(`Not read, above the table: ${above.join("; ").slice(0, 200)}.`);
  if (headings.length) warnings.push(`Rows with no figures were taken as headings: ${headings.slice(0, 6).map((h) => h.slice(0, 40)).join(", ")}.`);
  if (otherSheets.length) warnings.push(`Only one sheet of this file was read${t.name ? ` ("${t.name}")` : ""}. Send the others on their own: ${otherSheets.join(", ").slice(0, 200)}.`);

  const single = (col: Column, what: string): string | null => {
    const values = [...new Set(body.map((r) => cell(r, col)?.text.trim()).filter((v): v is string => !!v))];
    if (values.length > 1) warnings.push(`The sheet names ${values.length} different ${what}, so none was filed for the whole paper.`);
    return values.length === 1 ? values[0] : null;
  };
  if (money.size && marked < priced && [...money.values()][0] === "the price cells")
    checks.push({ lineNo: null, field: "currency", why: `Only ${marked} of ${priced} prices show a currency (${[...money.keys()][0]}). Check what the others are in.` });
  const [mk, where] = [...money.entries()][0] ?? [null, ""];
  const seen: CurrencySeen | null = mk ? { code: /^[A-Z]{3}$/.test(mk) ? mk : null, asPrinted: mk, where } : null;
  const dayText = single("docDate", "dates");
  const docDate = dayText ? readDay(dayText) : null;
  if (dayText && !docDate)
    checks.push({ lineNo: null, field: "docDate", why: `The date is "${dayText.slice(0, 40)}" in the sheet, which can be read as more than one day or as none, so it was left empty.` });
  if (map.has("qty")) checks.push(...lineArithmeticChecks(lines));
  const parsed: ParsedDocument = {
    // Without a quantity nothing was ordered: it is a list of prices.
    docType: map.has("qty") ? "portal_export" : "price_list",
    docNumber: single("docNumber", "invoice numbers"),
    docDate,
    referencesDocNumber: null,
    poNumber: null,
    vendorName: null,
    currency: seen?.code ?? "",
    currencySeen: seen,
    freight: null,
    fuelSurcharge: null,
    splitCaseFee: null,
    deliveryFee: null,
    depositTotal: null,
    otherCharges: null,
    ...doc,
    tax: taxes.sum(),
    discountTotal: discounts.sum(),
    lines,
    computedLinesTotal: null,
    tieOutDelta: null,
    tiesOut: null,
    confidence: 0,
    warnings: [...warnings, ...checks.map(checkSentence)],
    ...(checks.length ? { fieldChecks: checks } : {}),
    extractionModel: null,
  };
  const tied = map.has("qty") ? applyTieOut(parsed) : parsed;
  return { kind: "read", doc: { ...tied, confidence: Math.max(0.3, 0.9 - tied.warnings.length * 0.05) } };
}

/** Rows of one total that a sheet may split by rate and then sum: "KDV %10", "KDV %20", "Toplam KDV". */
class RateRows {
  private rated: number | null = null;
  private plain: number | null = null;
  private stated: number | null = null;
  add(value: number, row: TotalsRow): void {
    const cents = (a: number | null) => Math.round(((a ?? 0) + value) * 100) / 100;
    if (row.isSum) this.stated = value;
    else if (row.hasRate) this.rated = cents(this.rated);
    else this.plain = cents(this.plain);
  }
  sum(): number | null {
    if (this.stated !== null) return this.stated;
    if (this.rated === null || this.plain === null || this.rated === this.plain) return this.plain ?? this.rated;
    return Math.round((this.rated + this.plain) * 100) / 100;
  }
}

interface TotalsRow {
  /** "other" is one that is read and not kept (carried forward). */
  kind: "subtotal" | "tax" | "discountTotal" | "total" | "other";
  hasRate: boolean;
  isSum: boolean;
}

/** A row with an amount and no quantity or price that says one of these is no goods line, whatever else it says. */
const TOTALS_WORD = /\b(?:toplam|toplami|total|iskonto|iskontosu|indirim|indirimi|discount|kdv|vat|otv|matrah|matrahi|tevkifat|stopaj|yekun)\b/;

const labelOf = (cells: Cell[]): string => cells.find((c) => c.n === undefined && /\p{L}/u.test(c.text))?.text ?? "";

/** A row of the totals block, by its label. */
function totalsRow(label: string): TotalsRow | null {
  const key = fold(label).replace(/\b(?:tl|try|usd|eur|euro|gbp)\b/g, " ");
  const hasRate = /\byuzde\b/.test(key) || /^kdv \d+$/.test(key.trim());
  // "Vat 69" is a whisky: a number counts as a rate only beside a "%" or after "KDV".
  const base = (hasRate ? key.replace(/\b(?:yuzde|\d+)\b/g, " ") : key).replace(/\s+/g, " ").trim();
  const row = (kind: TotalsRow["kind"], isSum = false): TotalsRow => ({ kind, hasRate, isSum });
  if (/^(?:kdv )?matrah(?:i)?$/.test(base)) return row(hasRate ? "other" : "subtotal");
  if (/^(?:ara toplam|sub ?total|mal hizmet toplam tutari|(?:vergiler|kdv) haric toplam(?: tutar)?)$/.test(base)) return row("subtotal");
  if (/^(?:toplam kdv(?: tutari)?|hesaplanan toplam kdv|toplam hesaplanan kdv|kdv toplami|total (?:tax|vat))$/.test(base)) return row("tax", !hasRate);
  if (/^(?:(?:hesaplanan )?kdv(?: tutari)?|(?:sales )?tax|vat)$/.test(base)) return row("tax");
  if (/^(?:toplam (?:iskonto|indirim)(?: tutari)?|(?:iskonto|indirim) toplami|total discount)$/.test(base)) return row("discountTotal", !hasRate);
  if (/^(?:(?:genel )?(?:iskonto|indirim)(?: tutari)?|discount)$/.test(base)) return row("discountTotal");
  if (
    /^(?:(?:genel |dip )?toplam(?: tutar)?|odenecek(?: (?:toplam )?tutar)?|(?:kdv|vergiler) dahil (?:genel )?toplam(?: tutar)?|total|grand total|total due|amount due)$/.test(base)
  )
    return row("total");
  return /^(?:nakli yekun|devreden|carried forward|brought forward)$/.test(base) ? row("other") : null;
}

/** The marks that name a family of monies, and the codes that belong to it. */
const SIGN_OF: ReadonlyArray<readonly [string, RegExp]> = [
  ["$", /^(?:USD|CAD|AUD|NZD|HKD|SGD|MXN)$/],
  ["£", /^GBP$/],
  ["¥", /^(?:JPY|CNY)$/],
];

/** A currency column's own words: "Türk Lirası" is TRY. */
function moneyWord(said: string): string {
  const w = fold(said);
  if (/^turk liras/.test(w) || w === "lira") return "TRY";
  if (/^(?:abd|amerikan) dolari$/.test(w)) return "USD";
  return /^(?:euro|avro)$/.test(w) ? "EUR" : said;
}

function percentOf(c: Cell | null, figure: (c: Cell | null) => number | null): number | null {
  if (!c) return null;
  const n = c.n ?? figure({ text: c.text.replace(/%/g, "") });
  // 0.2 under "KDV %" may be 20 % or a fifth of one: no rate.
  return n !== null && n > 0 && n < 1 ? null : n;
}

/** A size in ml: "75 cl", "0,75 L", "750 ml", or a bare figure under a header that names its unit. */
function sizeOf(c: Cell | null, header: string, figure: (c: Cell | null) => number | null): number | null {
  if (!c) return null;
  const m = /^([\d.,]+)\s*(ml|cl|lt?|ltr|litre|liter)?\.?$/i.exec(c.text.trim());
  if (!m) return null;
  const n = c.n ?? figure({ text: m[1] });
  if (n === null) return null;
  const unit = (m[2] ?? /\b(ml|cl)\b/.exec(fold(header))?.[1] ?? (n >= 100 ? "ml" : "")).toLowerCase();
  if (!unit) return null;
  const ml = Math.round(n * (unit === "ml" ? 1 : unit === "cl" ? 10 : 1000));
  return ml >= 20 && ml <= 60_000 ? ml : null;
}

const headerWordMoney = (h: string): string | null => oneMoneyOf(/\b(TL|TRY|USD|EUR|GBP)\b/i.exec(h)?.[1]);

function kindOf(description: string | null): LineKind {
  const d = fold(description ?? "");
  if (/\b(?:crv|deposit|depozito)\b/.test(d)) return "deposit";
  return /^(?:nakliye|kargo|freight|delivery fee|fuel surcharge)\b/.test(d) ? "fee" : "goods";
}

const isUtf16 = (b: Buffer): boolean => b[0] === 0xff && b[1] === 0xfe;

/** Excel in Turkey saves CSV as windows-1254, which is not UTF-8 as soon as it holds an "ş". */
function decode(b: Buffer): string {
  if (isUtf16(b)) return b.subarray(2).toString("utf16le");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b).replace(/^\uFEFF/, "");
  } catch {
    return new TextDecoder("windows-1254").decode(b);
  }
}

/** `="00123"` is how a CSV keeps Excel from turning a code into a number. */
const asTyped = (c: string): string => /^="([^"]*)"$/.exec(c.trim())?.[1] ?? c;

function textTables(raw: string): Table[] {
  // Excel's own hint line, "sep=;".
  const hint = /^sep=(.)\r?\n/i.exec(raw);
  const text = hint ? raw.slice(hint[0].length) : raw;
  return (hint ? [hint[1]] : [";", ",", "\t", "|"]).map((delimiter) => {
    const read = readRecords(text, delimiter);
    const warnings: string[] = [];
    let records = read.records;
    if (read.unclosed) {
      warnings.push(`A quotation mark opened on row ${read.unclosed.row} of the file and never closed. Check the lines from there.`);
      records = [...records, ...readRecords(text.slice(read.unclosed.at), delimiter, { lineBound: true, firstRow: read.unclosed.row }).records];
    }
    return {
      name: null,
      rows: records.map((r) => ({ row: r.row, cells: r.cells.slice(0, MAX_COLUMNS).map((c) => ({ text: asTyped(c) })) })).filter((r) => r.cells.some((c) => c.text.trim())),
      // A list is only separated by ";" where "," is the decimal mark.
      lean: delimiter === ";" ? ("," as const) : null,
      warnings,
    };
  });
}

/** The visible sheets that hold anything, or why the file could not be opened. */
async function workbookTables(bytes: Buffer): Promise<Table[] | string> {
  const cannot = "This file could not be opened as an Excel workbook. Save it again as .xlsx or CSV and send that.";
  const tooLarge = "This workbook is too large to read. Save the sheet you need as CSV and send that.";
  const fits = unpacksWithin(bytes);
  if (fits !== "fits") return fits === "too_large" ? tooLarge : cannot;
  const ExcelJS = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  try {
    // Merges and validation rules are laid out cell by cell, and one may name
    // the whole sheet: seventeen billion cells. Neither holds a figure.
    await workbook.xlsx.load(bytes as unknown as ArrayBuffer, {
      ignoreNodes: ["mergeCells", "dataValidations", "conditionalFormatting", "extLst", "hyperlinks", "drawing", "picture", "tableParts"],
      maxRows: MAX_STORED_ROWS,
    } as never);
  } catch (e) {
    return /^Max row count/.test((e as Error)?.message) ? tooLarge : cannot;
  }
  const out: Table[] = [];
  for (const sheet of workbook.worksheets.filter((w) => w.state === "visible")) {
    const rows: Table["rows"] = [];
    let hidden = 0;
    sheet.eachRow((r, row) => {
      if (rows.length > MAX_ROWS) return;
      const cells: Cell[] = Array.from({ length: Math.min(r.cellCount, MAX_COLUMNS) }, () => ({ text: "" }));
      r.eachCell((c, i) => {
        if (i <= MAX_COLUMNS) cells[i - 1] = excelCell(c.value, c.numFmt);
      });
      if (!cells.some((c) => c.text.trim())) return;
      rows.push({ row, cells });
      if (r.hidden) hidden += 1;
    });
    if (rows.length) out.push({ name: sheet.name, rows, lean: null, warnings: hidden ? [`${hidden} row${hidden === 1 ? " is" : "s are"} hidden in the workbook and ${hidden === 1 ? "was" : "were"} read too.`] : [] });
  }
  return out;
}

function excelCell(value: unknown, numFmt: string | undefined): Cell {
  if (value === null || value === undefined) return { text: "" };
  if (typeof value === "number") {
    // A percent format stores 20 % as 0.2.
    const n = /%/.test(numFmt ?? "") ? Math.round(value * 1e6) / 1e4 : value;
    return { text: String(n), n, mark: excelFormatMark(numFmt) };
  }
  if (value instanceof Date) return { text: Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10) };
  if (typeof value !== "object") return { text: String(value) };
  const v = value as Record<string, unknown>;
  if (Array.isArray(v.richText)) return { text: v.richText.map((p: { text?: unknown }) => String(p?.text ?? "")).join("") };
  if ("result" in v || "formula" in v || "sharedFormula" in v)
    // A formula nobody calculated has no figure to show: that is not a blank cell.
    return v.result === undefined || v.result === null ? { text: "a formula with no saved result" } : excelCell(v.result, numFmt);
  if (typeof v.error === "string") return { text: v.error };
  return "text" in v ? excelCell(v.text, numFmt) : { text: "" };
}

/**
 * Whether the file unpacks to a size worth opening, found by unpacking it with
 * a limit. The size in the zip's own index is only what its writer claims.
 */
function unpacksWithin(b: Buffer): "fits" | "too_large" | "damaged" {
  let left = MAX_UNPACKED_BYTES;
  for (let p = b.indexOf("PK\x01\x02", 0, "latin1"); p >= 0; p = b.indexOf("PK\x01\x02", p + 4, "latin1")) {
    if (p + 46 > b.length) return "damaged";
    const [method, packed, local] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 20), b.readUInt32LE(p + 42)];
    if (local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50) return "damaged";
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    if (method === 0) left -= packed;
    else {
      try {
        const out = inflateRawSync(b.subarray(start), { maxOutputLength: Math.max(1, left) });
        // A row number past Excel's last one would be walked to one by one.
        if (/<(?:\w+:)?row\b[^>]*\sr\s*=\s*["'](?:\d{8,}|&)/.test(out.toString("latin1"))) return "damaged";
        left -= out.length;
      } catch (e) {
        return (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "too_large" : "damaged";
      }
    }
    if (left < 0) return "too_large";
  }
  return "fits";
}

function asText(tables: Table[]): string {
  return tables
    .map((t) => [t.name ? `Sheet: ${t.name}` : "", ...t.rows.map((r) => r.cells.map((c) => c.text.replace(/\s+/g, " ").trim()).join(" | "))].filter(Boolean).join("\n"))
    .join("\n\n");
}

import {
  Injectable,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  ModelClientError,
  ModelClientService,
  ModelSpendCeilingError,
  ModelSpendLedgerUnreadableError,
  NfEventRef,
} from "../../common/model-client/model-client.service";
import { NfVerdictService } from "../../common/model-client/nf-verdict.service";
import { PARSE_YIELD_BASIS } from "../../common/model-client/verdict-bases";
import { menuScanVerdict } from "./menu-scan-verdict";
import { keepPrintedSizes } from "./printed-sizes";
import { readMenuPrice } from "./menu-price";
import { isKitchenLine } from "../menu-line-view";
import {
  MENU_CATEGORY_VOCABULARY,
  MenuReadWarning,
  WineExtractItem,
} from "../wine-extract-item.interface";

type PageRange = { first: number; last: number };

/**
 * r113 menu-g6: pages of a split read that are done, of how many. Said after
 * each sequential chunk (a failed chunk is done too: it was tried). Never for
 * an unsplit read or a photo, where no page count is known.
 */
export type ReadProgress = { pagesDone: number; pagesTotal: number };
export type ReadProgressSink = (p: ReadProgress) => void;

/** Calls the sink and never lets it break the read. */
function tell(sink: ReadProgressSink | undefined, p: ReadProgress): void {
  if (!sink) return;
  try {
    sink(p);
  } catch {
    /* progress is a courtesy: a failed say never stops the read */
  }
}

/** The highest page a line may name (the printed_page column's check). */
export const MAX_PRINTED_PAGE = 200;

/**
 * Each line's page in the whole kept file (r110 menu-g4). The reader names a
 * page within the document it was sent: a chunk of a long PDF starts again
 * at 1, so a chunk covering pages 7-12 that says page 3 means page 9. A page
 * outside the chunk, not a whole number, or past MAX_PRINTED_PAGE is a guess
 * the review must not jump to, so it is null. `within`: a chunk's range,
 * "document" for one read of the whole file, null when the range is unknown
 * (a single photo, or a chunk whose range was not kept). Exported for the spec.
 */
export function placeOnPage(items: WineExtractItem[], within: PageRange | "document" | null): WineExtractItem[] {
  return items.map((item) => {
    const { page, ...rest } = item;
    let placed: number | null = null;
    if (within !== null && typeof page === "number" && Number.isInteger(page) && page >= 1) {
      const abs = within === "document" ? page : page + within.first - 1;
      const inside = within === "document" || abs <= within.last;
      if (inside && abs <= MAX_PRINTED_PAGE) placed = abs;
    }
    // No key when not known: the import writes it as null.
    return placed === null ? rest : { ...rest, printed_page: placed };
  });
}

/**
 * The reader's answer when the model refused the FILE, not the service (r36
 * menu audit N3). Every failed call used to be "Menu scan service temporarily
 * unavailable", so a phone photo past the model's 5 MB was told to try again
 * later, and failed again. A 413, or a 400 whose message is about the image or
 * document, is an answer about the file: it is said, with what to do, as a 422.
 * Anything else (401/403 is the key, 429 and 5xx are the service, a timeout
 * has no status) stays "temporarily unavailable".
 */
export function fileRefusal(error: unknown, isPdf: boolean): string | null {
  if (!(error instanceof ModelClientError) || error.status === null) return null;
  const said = (error.apiMessage ?? "").trim();
  const aboutFile = /image|document|pdf|file|media|size|bytes|dimension|pixel|exceed|too large|too big|too long|maximum/i;
  if (error.status !== 413 && !(error.status === 400 && aboutFile.test(said))) return null;
  const what = isPdf ? "PDF" : "photo";
  const theirWords = said ? ` (the reader said: ${said.slice(0, 200)})` : "";
  const tooLarge = error.status === 413 || /size|bytes|dimension|pixel|exceed|too large|too big|too long|maximum/i.test(said);
  if (tooLarge) {
    return isPdf
      ? `This PDF is too large for the menu reader${theirWords}. Divide the menu into smaller files and read each one. Nothing was read.`
      : `This photo is too large for the menu reader${theirWords}. Take it again a little further back, or save it as a JPEG under 5 MB, and read it again. Nothing was read.`;
  }
  return `The menu reader could not open this ${what}${theirWords}. Send it as a JPEG, PNG or PDF. Nothing was read.`;
}

/**
 * The menu read is WAITING, not broken: the house's AI spend record could not
 * be read, so nothing was sent (founder, 2026-09-21, ADR 0163 Q22 re-answered:
 * the ceiling fails closed for the menu-upload billed read, and the read
 * "waits and says why"). A 503 whose message is the reason, and its own type
 * so a multi-chunk read stops instead of reporting the chunk as a gap.
 */
export class MenuReadWaitingException extends ServiceUnavailableException {}

/**
 * Two things in this prompt are load-bearing and were both set by measurement.
 * (r110 menu-g1 added kind, section and the dish clause after that
 * measurement: the 0.909 identity agreement below is owed again, and a dense
 * mixed menu's truncation re-checked, before this prompt is merged.)
 *
 * `raw_text` is absent on purpose. It used to be requested and persisted to
 * menu_items.raw_extracted_text as an audit trail. An A/B over six real menus
 * (three runs each: with, without, and without-again to measure the model's
 * disagreement with itself) found dropping it is not a cost-for-accuracy
 * trade — it is strictly better on both:
 *
 *   - identity agreement with the original prompt was 0.909, HIGHER than the
 *     original prompt's agreement with its own rerun (0.888). The delta sits
 *     inside sampling noise.
 *   - absolute counts of priced wines were identical on every menu that fit
 *     in one response (331 vs 331 across four menus).
 *   - on Piccolo Sogno it was decisive: with raw_text the response hit the
 *     16,000-token cap and returned 122 priced wines; without it the same menu
 *     completed at 12,127 tokens and returned 159, against 174 priced lines in
 *     the PDF text layer. The audit field was costing whole wines.
 *   - output cost fell 27-32% per wine.
 *
 * `name` must not repeat the producer. The earlier wording ("'Merlot' or
 * 'Duckhorn Merlot' as printed") let the model choose, and it chose
 * differently between runs of the same menu — Rose Mary returned "Santa Lucia
 * Malvasia Istria" once and "Kozlović 'Santa Lucia' Malvasia Istria" the next
 * time. name feeds master_wine_library.normalized_name, which is a match key,
 * so a coin-flip there means the same wine fails to match itself across two
 * imports.
 *
 * `category` is a CLOSED vocabulary, and is the only field on a menu line that
 * decides what kind of drink it is. It reaches
 * master_wine_library.data_enrichment.menu_category, which is precedence rule 2
 * of wine_classify_beverage_kind() — so a beer line whose category says "beer"
 * becomes beverage_kind='beer' and lights the Beer register, and one whose
 * category is absent or free-text becomes 'unknown' and lights nothing. See
 * MENU_CATEGORY_VOCABULARY for why the member, not the printed heading.
 *
 * A DISH IS READ TOO (r28 onboarding audit, gap 1, 2026-11-13). The prompt
 * used to say "a restaurant beverage menu ... Extract EVERY drink", so a photo
 * of a food menu came back empty, while a typed or CSV dish was kept. A dish
 * now comes back with category exactly "food", the word the typed line sends
 * (MenuManualEntry's "Food" kind) and a kitchen hint (menu-line-view.ts
 * isKitchenLine). So a read dish takes the path every other dish takes: kept
 * on the menu, set aside from the drinks, never sent to the library resolver
 * (#1098). Its one price goes in bottle_price, as a typed dish's does. "food"
 * is deliberately NOT a MENU_CATEGORY_VOCABULARY member: that list says what
 * kind of drink a line is, and a dish is not one.
 */
const CATEGORY_VOCABULARY_CLAUSE =
  "For a drink, category MUST be exactly one of: " +
  MENU_CATEGORY_VOCABULARY.join(", ") +
  ". Choose it from the menu's own section heading where there is one " +
  "(a line under 'Draft Beer' is beer; under 'Reds by the Glass' is red), " +
  "otherwise from the item itself. Use the singular lowercase form listed " +
  "above, never the heading as printed, and never a word outside the list. " +
  "Omit category only when the line gives no basis at all for choosing one. ";

/**
 * THE MONEY A LINE IS PRINTED IN (r36 menu audit N1). A menu's prices were
 * taken as the house's money whatever the menu printed, so "€12" became 12 in
 * a lira house. The reader now names the money each line's prices are printed
 * in, as printed, and a second column when the menu prints two monies; the
 * gateway decides what the house takes (menus/menu-money.ts) and never
 * converts. The reader is told not to infer money from the country or the
 * language, the same rule the invoice reader keeps for `currencySeen`.
 */
const MONEY_CLAUSE =
  "currency is the money mark or code the prices you gave are printed with, " +
  "exactly as printed (for example '₺', 'TL', '€', 'EUR', '$', '£'), whether " +
  "it is printed beside the price or once for the whole menu or section. " +
  "Omit currency when the menu prints no money mark or code at all; never " +
  "infer it from the country, the language or the price's size. When a line " +
  "prints its price in more than one money (e.g. '₺450 / €12'), give the " +
  "first money's prices in by_glass_price and bottle_price with its currency, " +
  "and each other money's prices in also_priced as a list of " +
  "{ currency, by_glass_price, bottle_price } (e.g. 'Chianti ₺450 / €12' is " +
  '{"name":"Chianti","currency":"₺","bottle_price":450,"also_priced":[{"currency":"€","bottle_price":12}]}). ' +
  "A price is always a number, never a string with its mark. ";

/**
 * r108 menu-g10. description is the line's own printed description, short.
 * printed_marks are only the marks the menu PRINTS beside the line, as
 * printed; never a mark worked out from the name (a wrong "no nuts" is a
 * safety harm). raw_text comes back ONLY for a line that prints a mark: the
 * gateway keeps a mark only when it appears in that line's text
 * (printed-marks.ts), and the prompt's measured reason for leaving raw_text
 * out (above) is a cost on EVERY line, which this keeps to the few that
 * carry marks.
 */
const PRINTED_MARKS_CLAUSE =
  "description is the line's own printed description, at most 200 characters; omit it when none is printed. " +
  "printed_marks lists only the dietary or allergen marks the menu itself prints beside the line, exactly as printed " +
  "(a legend symbol or words such as 'V', 'VG', 'GF', a chilli symbol, 'contains nuts'); " +
  "never work a mark out from the name or the ingredients, and omit printed_marks when the line prints none. " +
  "On a line that prints a mark, and only then, also return raw_text: the line exactly as printed. ";

/**
 * r109 menu-g3. A line that prints more than one size or portion (a rakı at
 * 20/35/70 cl) returns every one in sizes, as printed, and raw_text so the
 * gateway can check each label is on the line (printed-sizes.ts). The two
 * house prices are filled exactly as before: sizes never move them.
 */
const PRINTED_SIZES_CLAUSE =
  "When a line prints more than one size or portion with its own price, also return sizes: " +
  "[{ label, ml, price }] for every one, exactly as printed (label as printed such as '20 cl' or 'half', " +
  "ml only when the size is a volume, price as printed), and raw_text: the line exactly as printed. " +
  "Still fill by_glass_price and bottle_price exactly as you would without sizes. Omit sizes on a line with one price. ";

/**
 * r111 menu-g3. A two-language menu ("Mercimek çorbası / Lentil soup 180")
 * keeps both printed names on one line: name is the first as printed,
 * name_alt the other, exactly as printed. Never a translation: a line that
 * prints one language returns no name_alt. The gateway keeps name_alt only
 * when it differs from name (menus.service keepNameAlt) and never splits a
 * name on " / " itself: "Pinot Gris / Grigio" is one name.
 */
const NAME_ALT_CLAUSE =
  "When a line prints its name in two languages, name is the name as printed first and name_alt is the same line's " +
  "name in the second printed language, exactly as printed; never translate, and omit name_alt when the line prints " +
  "its name in one language only. ";

/**
 * r112 menu-g2. Options and add-ons a line prints ("add chicken +4", "choice
 * of fries or salad") come back in options with raw_text, so the gateway can
 * keep only labels that are on the line (printed-options.ts). Sizes stay in
 * sizes: the clause names the split, because "Small 8 / Large 12" read as two
 * options would never reach printed_sizes.
 */
const PRINTED_OPTIONS_CLAUSE =
  "When a line prints options or add-ons (e.g. 'add chicken +4', 'choice of fries or salad', 'extra shot 1.50'), " +
  "also return options: [{ label, price }] for every one, exactly as printed (price as printed with its sign and money " +
  "mark, omitted when the option prints none), and raw_text: the line exactly as printed. Sizes or portions of the " +
  "line itself go in sizes, never in options. Never add an option the menu does not print. ";

/** What a dish carries. See "A DISH IS READ TOO" above. */
const DISH_CLAUSE =
  "A dish (any food: starters, mains, sides, salads, pasta, pizza, desserts " +
  "and anything else the kitchen serves) is not a drink: its category is " +
  'exactly "food", whatever its section is called. Give a dish its name and ' +
  "its one price in bottle_price, and omit producer, vintage, region, " +
  "grape_variety and by_glass_price for it (e.g. 'Tiramisu 9' is " +
  '{"name":"Tiramisu","category":"food","bottle_price":9}). A dessert wine, ' +
  "port or sherry is a drink, not a dish. " +
  // r110 menu-g1: say which a line is, and keep a dish's printed section.
  'kind is "dish" for a dish and "drink" for a drink. A dish also returns section: ' +
  "its printed section heading exactly as printed, and description and printed_marks " +
  "as a drink does (e.g. 'Çorbalar ... Mercimek çorbası 180' is " +
  '{"kind":"dish","name":"Mercimek çorbası","category":"food","section":"Çorbalar","bottle_price":180}). ';

/**
 * The fields the reader is asked to return, in the order the prompt names them
 * (r111 menu-r111-4, r110 WALK F4). One list, so a field a PR adds is one
 * element and its spec asserts that token: #2590 (sizes), #2619 (kind,
 * section) and #2627 (page) each rewrote the whole literal and each spec
 * pinned the whole list, so any two of them conflicted in three places.
 * Changing this list changes the billed prompt: re-measure the identity
 * agreement (above) before it is merged.
 */
export const PROMPT_FIELDS = [
  "kind",
  "name",
  // r111 menu-g3 (#2769): the line's name in the menu's second printed language.
  "name_alt",
  "producer",
  "category",
  "section",
  "vintage",
  "region",
  "grape_variety",
  "by_glass_price",
  "bottle_price",
  // r36 N1: the money each line is printed in, and a second price it prints.
  "currency",
  "also_priced",
  "description",
  "printed_marks",
  "sizes",
  // r112 menu-g2: the options and add-ons a line prints; never a size, never a house price.
  "options",
  // r110 menu-g4: the page of the kept file the line is printed on.
  "page",
] as const;

export const WINE_EXTRACTION_PROMPT =
  "You are analyzing a restaurant menu image. " +
  "Extract EVERY drink listed, not only the wines — beer, cider, sake, " +
  "spirits, whiskey, cocktails, soft drinks and non-alcoholic listings all " +
  "count, and a menu that prints them in their own sections still prints " +
  "them — and EVERY dish listed as well. For each item return JSON: " +
  `{ ${PROMPT_FIELDS.join(", ")} }. ` +
  CATEGORY_VOCABULARY_CLAUSE +
  NAME_ALT_CLAUSE +
  DISH_CLAUSE +
  MONEY_CLAUSE +
  PRINTED_MARKS_CLAUSE +
  PRINTED_SIZES_CLAUSE +
  PRINTED_OPTIONS_CLAUSE +
  // r110 menu-g4: the review opens the kept file at this page.
  "page is the 1-based page of this document the line is printed on (the first page sent is 1). " +
  "producer is the winery/estate/château name, or the brewery/distillery for " +
  "a beer or a spirit. " +
  "vintage, region and grape_variety describe wine — omit all three on a " +
  "line that is not wine rather than inventing them. " +
  "name is the drink's cuvée or label designation ONLY — do NOT repeat the producer in it, " +
  "and do NOT include the vintage, region, country or price " +
  "(e.g. for '2019 Duckhorn Merlot, Napa Valley 120', producer is 'Duckhorn', name is 'Merlot', " +
  "vintage is '2019', region is 'Napa Valley', bottle_price is 120). " +
  // 0d (BEVERAGE_CATALOGUE_PLAN.md; arch §3.5): the prior instruction here —
  // "if only one name prints, set producer to the same value as name" — is
  // what put an appellation into producer. A menu line reading just
  // "Hermitage Blanc" or "Cornas" is a REGION with no producer visible, and
  // the old rule copied that region string into producer verbatim, so six
  // different Hermitage Blanc wines (different growers, different prices)
  // landed as six IDENTICAL library rows with no way to tell them apart —
  // not a matcher bug, an extraction one. The two cases below are genuinely
  // different and must not collapse into one rule again.
  "Some listings print ONLY a region or appellation with no producer visible " +
  "(e.g. 'Hermitage', 'Cornas', 'Côte-Rôtie', 'Chablis', 'Sancerre') — these are " +
  "PLACES, not wineries. When that happens, put the term in region (never in " +
  "name or producer) and OMIT producer entirely — an omitted producer is later " +
  "recorded as genuinely unknown; a region copied into producer would falsely " +
  "claim the place IS the winery, and would make this wine indistinguishable " +
  "from every other producer's wine from the same place. " +
  "Only set producer equal to name when the printed text is unambiguously a " +
  "producer/estate name standing alone with no separate cuvée (e.g. a menu " +
  "printing just 'Opus One') — never when the printed text names a place. " +
  "If in doubt whether a word is a producer or a place, prefer omitting " +
  "producer over guessing — a missing producer can be researched later; a " +
  "wrong one propagates. " +
  "Return ONLY a JSON array with no surrounding text. " +
  "If a field is not visible, omit it. " +
  'Examples: [{"name":"Merlot","producer":"Duckhorn","category":"red","vintage":"2019","region":"Napa Valley","bottle_price":120},' +
  '{"name":"Pale Ale","producer":"Sierra Nevada","category":"beer","by_glass_price":9},' +
  '{"name":"Yeni Rakı","category":"spirit","bottle_price":1250,"raw_text":"Yeni Rakı 20 cl 450 / 35 cl 700 / 70 cl 1250",' +
  '"sizes":[{"label":"20 cl","ml":200,"price":450},{"label":"35 cl","ml":350,"price":700},{"label":"70 cl","ml":700,"price":1250}]}]';

/**
 * Each line's sizes, as kept by printed-sizes.ts (a line keeps none when
 * fewer than two read). Sizes whose price did not read are counted into one
 * read note, so the house is told some were left off. Exported for the spec.
 */
export function keepSizesOf(items: WineExtractItem[], warnings: MenuReadWarning[]): WineExtractItem[] {
  let unread = 0;
  const out = items.map((item) => {
    if (item.sizes === undefined) return item;
    const kept = keepPrintedSizes(item.sizes, item.raw_text);
    unread += kept.unread;
    const { sizes: _dropped, ...rest } = item;
    return kept.sizes ? { ...rest, sizes: kept.sizes } : rest;
  });
  if (unread > 0) warnings.push({ kind: "size_price_unread", pages: null, count: unread });
  return out;
}

/** The fields only a drink carries; a read dish keeps none of them. */
const DRINK_ONLY_FIELDS = ["producer", "vintage", "region", "grape_variety", "by_glass_price"] as const;

/**
 * A read dish as a kitchen line (r110 menu-g1, ADR 0213 #17: kitchen lines are
 * counted, never silently dropped). menu_items stores no kitchen flag: every
 * later read (menu-line-view.ts lineForViewer, the carry's isKitchenItem)
 * decides it again from category, raw line and name. So the category stored
 * must read as a kitchen line on its own, or a soup under "Çorbalar" would be
 * read back as a drink and carried to the house as a bottle at its price.
 * The printed section is kept as category when it reads as a kitchen section
 * by that same test ("Mains", "Soups"); otherwise the category is "food".
 * Its one price stays in bottle_price, the column a CSV kitchen line uses; a
 * price the reader sent as text goes through the one price reader, and a
 * price that does not read is left off, never 0. Exported for the spec.
 */
export function readDishesOf(items: WineExtractItem[]): WineExtractItem[] {
  return items.map((item) => {
    if (item.kind !== "dish") return item;
    const dish: WineExtractItem = { ...item };
    for (const k of DRINK_ONLY_FIELDS) delete (dish as any)[k];
    delete dish.section;
    const price: unknown = item.bottle_price;
    delete dish.bottle_price;
    if (typeof price === "number" && Number.isFinite(price) && price >= 0) dish.bottle_price = price;
    else if (typeof price === "string") {
      const read = readMenuPrice(price);
      if (read.amount !== null) dish.bottle_price = read.amount;
    }
    const section = typeof item.section === "string" ? item.section.trim() : "";
    const asLine = dish as unknown as Record<string, unknown>;
    dish.category = section && isKitchenLine(section, dish.raw_text, asLine) ? section : "food";
    dish.kitchen_line = true;
    return dish;
  });
}

/** What a house is told when this gateway has no menu reader switched on. */
/** A web page's visible text: sent as a plain-text document, never as base64 (DD-r108-66). */
const PAGE_TEXT = "text/plain";

export const MENU_READER_OFF =
  "The menu reader is not switched on here, so nothing was read. Type the lines in instead, or try again later.";

function countOf(parts: WineExtractItem[][]): number {
  return parts.reduce((n, p) => n + p.length, 0);
}

/** How many lines either side of a seam are compared. */
export const SEAM_WINDOW = 3;

/**
 * A line folded for comparison: every letter and digit of any script kept,
 * accents dropped, case and punctuation ignored. Cyrillic, Greek and Arabic
 * names keep their letters (the old fold kept a-z0-9 only, so they folded to
 * nothing and every such line after the first was dropped).
 */
function fold(v: unknown): string {
  return String(v ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * The whole printed line as a key, or null when its name has no letter or
 * digit to compare: such a line is never taken for a repeat.
 */
function lineKey(item: WineExtractItem): string | null {
  const name = fold(item.name);
  if (name === "") return null;
  const price = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : fold(v));
  return [
    fold(item.producer),
    name,
    fold(item.vintage),
    fold(item.category),
    price(item.by_glass_price),
    price(item.bottle_price),
  ].join("|");
}

/**
 * Join the chunks of a split PDF, dropping a line only when it is the SAME
 * printed line read twice across a seam (r36 menu audit N8).
 *
 * Chunks are page ranges that do not overlap, so a line can come back twice
 * only at a page break: the last lines of one range and the first lines of the
 * next. The old dedupe compared every line with every other on
 * producer|name|vintage folded to a-z0-9, so it also dropped real lines: a
 * dish ("Salad") or "House Red" printed again pages later, two sizes of one
 * beer, and every Cyrillic, Greek or Arabic name after the first (they folded
 * to an empty key). Now a line is dropped only when it is among the first
 * SEAM_WINDOW lines of a chunk, its whole line (producer, name, vintage,
 * category and both prices) equals one of the last SEAM_WINDOW lines of the
 * chunk before, and its name has a letter or digit. A repeat kept by mistake
 * is a line the person can see and discard; a line dropped by mistake is gone
 * without a trace.
 */
export function dropSeamRepeats(parts: WineExtractItem[][]): WineExtractItem[] {
  const out: WineExtractItem[] = [];
  let tail = new Set<string>();
  for (const part of parts) {
    part.forEach((item, idx) => {
      const key = idx < SEAM_WINDOW ? lineKey(item) : null;
      if (key !== null && tail.has(key)) return;
      out.push(item);
    });
    // An empty or failed chunk ends the seam: the next chunk's pages do not
    // follow the ones before it.
    tail = new Set(
      part
        .slice(-SEAM_WINDOW)
        .map(lineKey)
        .filter((k): k is string => k !== null),
    );
  }
  return out;
}

@Injectable()
export class ScanParserService {
  private readonly logger = new Logger(ScanParserService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly modelClient: ModelClientService,
    private readonly nfVerdicts: NfVerdictService,
  ) {}

  /** `parse`, plus the page ranges that errored or were cut off (ADR 0213 #17). */
  async parseWithWarnings(
    imageBase64: string,
    restaurantId?: string,
    onProgress?: ReadProgressSink,
  ): Promise<{ items: WineExtractItem[]; warnings: MenuReadWarning[] }> {
    const warnings: MenuReadWarning[] = [];
    const items = await this.parse(imageBase64, restaurantId, false, warnings, onProgress);
    return { items, warnings };
  }

  /**
   * Only pages `range.first`..`range.last` of a kept PDF, read as one file
   * (r114 menu, DD-r113-26: a draft reads its missed pages again). The pages
   * are copied into a new PDF so the reader is sent those pages alone; pages
   * and warnings come back on the COPY's numbering (the caller moves them
   * onto the whole file). Not a PDF, or a range outside the file: `null`.
   */
  async parsePagesWithWarnings(
    pdfBase64: string,
    range: PageRange,
    restaurantId?: string,
  ): Promise<{ items: WineExtractItem[]; warnings: MenuReadWarning[] } | null> {
    if (this.detectMediaType(pdfBase64) !== "application/pdf") return null;
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(Buffer.from(pdfBase64, "base64"), { ignoreEncryption: true });
    if (range.first < 1 || range.last < range.first || range.last > doc.getPageCount()) return null;
    const out = await PDFDocument.create();
    const at = Array.from({ length: range.last - range.first + 1 }, (_, i) => range.first - 1 + i);
    for (const page of await out.copyPages(doc, at)) out.addPage(page);
    const copy = Buffer.from(await out.save()).toString("base64");
    return this.parseWithWarnings(copy, restaurantId);
  }

  /**
   * A web page's visible text, read as a menu (DD-r108-66, POST
   * /menus/import-url). One plain-text document block in place of the photo
   * or PDF block, with the same prompt and reply shape. Text cannot be split
   * by page, so a cut-off reply keeps what it read and says so.
   */
  async parseTextWithWarnings(
    pageText: string,
    restaurantId?: string,
  ): Promise<{ items: WineExtractItem[]; warnings: MenuReadWarning[] }> {
    if (!this.configService.get<string>("ANTHROPIC_API_KEY")) {
      this.logger.error("Menu read refused: ANTHROPIC_API_KEY is not set on this gateway");
      throw new ServiceUnavailableException(MENU_READER_OFF);
    }
    const read = await this.parseOne(pageText, PAGE_TEXT, false, restaurantId, false);
    const warnings: MenuReadWarning[] = [];
    if (read.truncated) warnings.push({ kind: "truncated", pages: null });
    else if (read.unreadable) warnings.push({ kind: "unreadable_reply", pages: null });
    return { items: read.items, warnings };
  }

  /**
   * Extract wines from a menu image or PDF.
   *
   * Large PDFs are split into page-range chunks and extracted separately, then
   * merged. Measured on datasets/annotation_inbox/pdfs with the current
   * prompt, a wine costs 59-96 output tokens depending on how many optional
   * fields the menu prints (mean 84 over four menus that completed in one
   * response). So one response holds roughly 170-270 wines, and the largest
   * menus in that corpus — RL Restaurant, Saison, Obelix, Rose Mary — all
   * exceed it and return stop_reason=max_tokens.
   *
   * Splitting is preferred over raising max_tokens, which is already at the
   * practical non-streaming ceiling. Note the per-wine cost is a range, not a
   * constant, which is why the split trigger below is the reported
   * stop_reason rather than an estimate derived from it.
   */
  async parse(
    imageBase64: string,
    restaurantId?: string,
    arrival = false,
    warnings: MenuReadWarning[] = [],
    onProgress?: ReadProgressSink,
  ): Promise<WineExtractItem[]> {
    const items = await this.parseRaw(imageBase64, restaurantId, arrival, warnings, onProgress);
    return keepSizesOf(readDishesOf(items), warnings);
  }

  private async parseRaw(
    imageBase64: string,
    restaurantId?: string,
    arrival = false,
    warnings: MenuReadWarning[] = [],
    onProgress?: ReadProgressSink,
  ): Promise<WineExtractItem[]> {
    const apiKey = this.configService.get<string>("ANTHROPIC_API_KEY");
    if (!apiKey) {
      // The operator's fix goes to the log; the house is told what it can do.
      // The sentence is stored as the read's failure and shown on /menu.
      this.logger.error("Menu read refused: ANTHROPIC_API_KEY is not set on this gateway");
      throw new ServiceUnavailableException(MENU_READER_OFF);
    }

    // Infer image media type from base64 prefix bytes
    const mediaType = this.detectMediaType(imageBase64);

    const isPdf = mediaType === "application/pdf";

    // Page count alone is a poor predictor of output size: RL Restaurant
    // truncates at 12 pages (491 priced lines, ~41/page) while Theodora fits
    // at 65 pages (328 lines, ~5/page). So pre-split only the obviously-large
    // PDFs — where one request is near-certain waste — and otherwise let
    // truncation itself trigger the split. That costs one wasted call on a
    // dense short menu and zero on everything else, without guessing a
    // density threshold the corpus would immediately violate.
    if (isPdf) {
      const ranges: PageRange[] = [];
      const preSplit = await this.splitPdfIfLarge(imageBase64, {
        arrival,
        ranges,
        warnings,
      });
      if (preSplit.length > 1)
        return this.parseChunks(
          preSplit,
          restaurantId,
          0,
          arrival,
          warnings,
          ranges,
          onProgress,
        );
    }

    const first = await this.parseOne(
      imageBase64,
      mediaType,
      isPdf,
      restaurantId,
      arrival,
    );
    if (first.truncated && !isPdf && arrival)
      throw new ServiceUnavailableException(
        "The menu reading was cut short. Use a clearer or smaller image; no items were imported.",
      );
    // One read of the whole file: a PDF's page is its own; a photo has none.
    const firstItems = placeOnPage(first.items, isPdf ? "document" : null);
    if (!first.truncated) {
      if (first.unreadable) warnings.push({ kind: "unreadable_reply", pages: null });
      return firstItems;
    }
    if (!isPdf) {
      warnings.push({ kind: "truncated", pages: null });
      return firstItems;
    }

    const ranges: PageRange[] = [];
    const retryWarnings: MenuReadWarning[] = [];
    const chunks = await this.splitPdfIfLarge(imageBase64, {
      force: true,
      arrival,
      ranges,
      warnings: retryWarnings,
    });
    if (chunks.length <= 1) {
      if (arrival)
        throw new ServiceUnavailableException(
          "The PDF reading was cut short. Divide the menu into smaller files; nothing was imported.",
        );
      // Single-page PDF, or unsplittable — the salvaged partial is all there is.
      this.logger.error(
        `Menu truncated and could not be split — importing ` +
          `${first.items.length} partial item(s)`,
      );
      warnings.push({ kind: "truncated", pages: null });
      return firstItems;
    }

    this.logger.log(
      `Menu truncated on a single request — retrying as ${chunks.length} page-range chunk(s)`,
    );
    // The split restarts the read with a page count: the new total is said.
    const retried = await this.parseChunks(
      chunks,
      restaurantId,
      0,
      arrival,
      retryWarnings,
      ranges,
      onProgress,
    );
    // Keep whichever run recovered more; a split should always win, but never
    // return less than the first attempt already proved was extractable.
    if (arrival || retried.length >= first.items.length) {
      warnings.push(...retryWarnings);
      return retried;
    }
    warnings.push({ kind: "truncated", pages: null });
    return firstItems;
  }

  /**
   * Extract each chunk in sequence and merge, de-duplicating across the seam.
   *
   * Sequential rather than parallel: a 40-page menu is 3-4 chunks, and firing
   * them concurrently multiplies the burst against the org's rate limit for no
   * meaningful latency win on an import that is already asynchronous.
   *
   * A chunk that fails does not abort the rest — a partial menu with a loud
   * error beats losing the whole import, matching how truncation is handled.
   */
  private async parseChunks(
    chunks: string[],
    restaurantId?: string,
    depth = 0,
    arrival = false,
    warnings: MenuReadWarning[] = [],
    ranges: PageRange[] = [],
    onProgress?: ReadProgressSink,
  ): Promise<WineExtractItem[]> {
    // r113 menu-g6: the top-level split knows the page count; a finer split
    // inside one chunk only says its pages done, never a new total.
    const pagesTotal = ranges.length > 0 ? ranges[ranges.length - 1].last : null;
    if (depth === 0 && pagesTotal !== null) tell(onProgress, { pagesDone: 0, pagesTotal });
    const doneThrough = (pages: PageRange | null) => {
      if (pages) tell(onProgress, { pagesDone: pages.last, pagesTotal: pagesTotal ?? pages.last });
    };
    // Splitting once is not always enough. RL Restaurant packs ~27 wines per
    // page, so even a 6-page chunk overflows the output cap. Rather than guess
    // a page size that survives the densest menu, halve again whenever a chunk
    // reports truncation — the cap itself is the signal. Bounded so a
    // pathological PDF cannot recurse indefinitely.
    const MAX_SPLIT_DEPTH = 3;
    // One list per chunk, in page order: a seam is between two of them.
    const parts: WineExtractItem[][] = [];
    const failed: number[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const pages = ranges[i] ?? null;
      try {
        const read = await this.parseOne(
          chunks[i],
          "application/pdf",
          true,
          restaurantId,
          arrival,
        );
        const { truncated, unreadable } = read;
        const items = placeOnPage(read.items, pages);

        if (truncated && depth < MAX_SPLIT_DEPTH) {
          const finerRanges: PageRange[] = [];
          const finer = await this.splitPdfIfLarge(chunks[i], {
            force: true,
            pagesPerChunk: 2,
            arrival,
            ranges: finerRanges,
          });
          if (finer.length > 1) {
            this.logger.log(
              `Menu chunk ${i + 1}/${chunks.length} still truncated — ` +
                `re-splitting into ${finer.length} (depth ${depth + 1})`,
            );
            const deeperWarnings: MenuReadWarning[] = [];
            const deeper = await this.parseChunks(
              finer,
              restaurantId,
              depth + 1,
              arrival,
              deeperWarnings,
              pages
                ? finerRanges.map((r) => ({
                    first: r.first + pages.first - 1,
                    last: r.last + pages.first - 1,
                  }))
                : [],
              // The finer pages are said against the whole file's count.
              onProgress && pagesTotal !== null ? (p) => tell(onProgress, { pagesDone: p.pagesDone, pagesTotal }) : undefined,
            );
            // Never regress: keep whichever pass recovered more.
            if (arrival || deeper.length >= items.length) {
              parts.push(deeper);
              warnings.push(...deeperWarnings);
            } else {
              parts.push(items);
              warnings.push({ kind: "truncated", pages });
            }
            continue;
          }
        }

        // Arrival keeps no warnings, so a range it could not read is refused,
        // not dropped (an unreadable reply included).
        if ((truncated || unreadable) && arrival)
          throw new ServiceUnavailableException(
            "A menu page range was incomplete.",
          );
        parts.push(items);
        if (truncated) warnings.push({ kind: "truncated", pages });
        else if (unreadable) warnings.push({ kind: "unreadable_reply", pages });
        this.logger.log(
          `Menu chunk ${i + 1}/${chunks.length}: ${items.length} item(s)` +
            (truncated ? " (still truncated — cannot split further)" : ""),
        );
      } catch (err: any) {
        if (err instanceof HttpException && err.getStatus() === 429) throw err;
        // Not a gap in the menu: the whole read waits and says why.
        if (err instanceof MenuReadWaitingException) throw err;
        failed.push(i + 1);
        parts.push([]);
        warnings.push({ kind: "chunk_failed", pages });
        this.logger.error(
          `Menu chunk ${i + 1}/${chunks.length} failed: ${err?.message}`,
        );
      } finally {
        // Tried is done: a failed range is said in the warnings, not left as "still reading".
        doneThrough(pages);
      }
    }

    if (failed.length === chunks.length) {
      throw new ServiceUnavailableException(
        "Menu scan failed — every page range errored",
      );
    }
    if (failed.length > 0) {
      if (arrival)
        throw new ServiceUnavailableException(
          "Some menu pages could not be read. No items were imported. Retry with a smaller file.",
        );
      this.logger.error(
        `Menu extracted with gaps — chunk(s) ${failed.join(", ")} of ` +
          `${chunks.length} failed; ${countOf(parts)} item(s) recovered`,
      );
    }

    const merged = dropSeamRepeats(parts);
    this.logger.log(
      `Menu split into ${chunks.length} chunk(s): ${countOf(parts)} item(s) ` +
        `-> ${merged.length} after dedupe`,
    );
    return merged;
  }

  private async parseOne(
    imageBase64: string,
    mediaType: string,
    isPdf: boolean,
    restaurantId?: string,
    arrival = false,
  ): Promise<{
    items: WineExtractItem[];
    truncated: boolean;
    /** The reply was not a list of lines (an empty list is not this). */
    unreadable: boolean;
  }> {
    // OD-59 / P3.0: an unreadable response and a menu page with no wines on it
    // are different outcomes that used to record identically — see
    // ./menu-scan-verdict.ts.
    const eventRef = new NfEventRef();
    try {
      // P1 NF-A: routed through the model client, which returns the RAW
      // payload — the stop_reason read below is this parser's truncation
      // signal and drives the semantic re-chunking retry, which stays
      // entirely this file's logic. The client's transport retry never
      // touches it (max_tokens arrives as HTTP 200).
      const payload: any = await this.modelClient.call({
        body: {
          model: "claude-haiku-4-5",
          // A real wine list costs ~55-60 output tokens per wine, so 4096 —
          // the previous value — truncated the JSON on any menu past ~70
          // wines. Measured against datasets/annotation_inbox/pdfs: a 2-page,
          // 76-wine list needs 4,363 tokens and a 13-page, 199-wine list needs
          // 11,808, so three of four sampled menus silently produced nothing
          // (the truncated array failed JSON.parse and parseJsonResponse
          // returned []). 16000 covers ~270 wines and stays under the
          // non-streaming HTTP timeout; past that the stop_reason check below
          // reports the truncation instead of hiding it.
          max_tokens: 16000,
          messages: [
            {
              role: "user",
              content: [
                mediaType === PAGE_TEXT
                  ? { type: "document", source: { type: "text", media_type: PAGE_TEXT, data: imageBase64 } }
                  : {
                      type: isPdf ? "document" : "image",
                      source: {
                        type: "base64",
                        media_type: mediaType,
                        data: imageBase64,
                      },
                    },
                { type: "text", text: WINE_EXTRACTION_PROMPT },
              ],
            },
          ],
        },
        // A full 16,000-token response takes ~100s at Haiku's measured
        // throughput (~160 tok/s; Rose Mary produced 11,808 tokens in 73s).
        // A 60s timeout fired *before* a large menu could finish —
        // converting truncation into a hard failure and hiding the
        // stop_reason signal the split retry depends on. LOAD-BEARING
        // override of the client's 60s default; do not shrink it.
        timeoutMs: 180_000,
        // The menu-upload billed read: if the house's spend ledger cannot be
        // read, this call is not made (founder, 2026-09-21, ADR 0163 Q22).
        spendLedgerUnreadable: "closed",
        // ...and being OVER the allowance never refuses it, first attempt or
        // retry (founder, 2026-09-21, round 6c: "never refuse a menu read";
        // tiers later). ADR 0193 round 3, answer 2.
        allowance: "unlimited",
        nf: {
          subjectId: "ScanParser",
          taskType: "menu_scan",
          stimulus: mediaType === PAGE_TEXT ? "menu_page_text" : isPdf ? "menu_pdf" : "menu_image",
          choice: "wine_extraction",
          restaurantId: restaurantId ?? null,
          // The request-scoped correlation id (ALS) already groups every
          // chunk of one import under one id — the "one menu cost $X across
          // 9 calls" query the schema could never answer before.
          eventRef,
        },
      });

      const content: string = payload?.content?.[0]?.text ?? "";
      const stopReason: string = payload?.stop_reason ?? "";
      const parsed = this.parseJsonResponseGraded(content);
      const items = parsed.items;

      // Truncation used to be invisible: the cut-off array failed JSON.parse
      // and the caller got an empty list indistinguishable from "this menu had
      // no wines". Salvage keeps the partial result, and the flag lets the
      // caller re-run the same PDF split into page ranges.
      const truncated = stopReason === "max_tokens";
      if (truncated) {
        this.logger.warn(
          `Menu extraction hit the 16000-token output cap — salvaged ` +
            `${items.length} wine(s) from a truncated response`,
        );
      }
      this.nfVerdicts.record(
        eventRef,
        PARSE_YIELD_BASIS,
        menuScanVerdict({
          parseStatus: parsed.parseStatus,
          itemCount: items.length,
          truncated,
          responseChars: content.length,
        }),
      );
      const unreadable =
        parsed.parseStatus === "unparseable" ||
        parsed.parseStatus === "parsed_not_array";
      return { items, truncated, unreadable };
    } catch (error) {
      // Scoped to arrival (codex-audit/C2-adopt.md #8): this used to convert
      // unconditionally, which turned the legacy /menus scan's 503 into a 429
      // too. The legacy path keeps its original "temporarily unavailable"
      // wording below; only arrival gets the more specific ceiling message.
      if (error instanceof ModelSpendCeilingError && arrival)
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      if (error instanceof ModelSpendLedgerUnreadableError) {
        this.logger.warn(`Menu read waiting: ${error.message}`);
        throw new MenuReadWaitingException(error.message);
      }
      this.logger.error(`Scan parser LLM call failed: ${error.message}`);
      const aboutTheFile = fileRefusal(error, isPdf);
      if (aboutTheFile !== null) throw new UnprocessableEntityException(aboutTheFile);
      throw new ServiceUnavailableException(
        "Menu scan service temporarily unavailable",
      );
    }
  }

  /**
   * Split a PDF into page-range chunks when it is large enough to risk hitting
   * the output token cap. Returns `[original]` unchanged when splitting is
   * unnecessary or impossible, so the caller never has to special-case it.
   *
   * PAGES_PER_CHUNK is set from measurement, not intuition: the densest menu
   * in the corpus (Obelix) ran ~19 wines/page and truncated at 13 pages, so a
   * 10-page chunk leaves roughly 2.7x headroom under the ~270-wine ceiling
   * even on a denser list.
   */
  private async splitPdfIfLarge(
    base64: string,
    opts: {
      force?: boolean;
      pagesPerChunk?: number;
      arrival?: boolean;
      ranges?: PageRange[];
      /** Gets a `page_cap` warning when pages past MAX_PAGES are dropped. */
      warnings?: MenuReadWarning[];
    } = {},
  ): Promise<string[]> {
    // `force` is used on the truncation retry, where page count already
    // proved to be the wrong signal — split whatever we have.
    const SPLIT_THRESHOLD_PAGES = opts.force ? 1 : 12;
    const PAGES_PER_CHUNK = opts.pagesPerChunk ?? (opts.force ? 6 : 10);

    let source: Buffer;
    try {
      source = Buffer.from(base64, "base64");
    } catch {
      return [base64];
    }

    try {
      // Lazy import: only large PDFs pay the cost of loading pdf-lib.
      const { PDFDocument } = await import("pdf-lib");
      const doc = await PDFDocument.load(source, { ignoreEncryption: true });
      const pageCount = doc.getPageCount();
      if (pageCount <= SPLIT_THRESHOLD_PAGES) return [base64];

      // OD-55 — loop-bound injection (CodeQL `js/loop-bound-injection`, high).
      // `pageCount` is read straight out of an UPLOADED PDF, and parseChunks
      // makes one PAID MODEL CALL per chunk. A 50,000-page PDF is ~8,300 calls
      // from a single upload. MAX_SPLIT_DEPTH bounds recursion depth; nothing
      // bounded breadth, which is the cheaper attack.
      //
      // The P1 per-restaurant spend ceiling limits the blast radius but does not
      // fix this: it stops the bill, after the loop has already been running.
      //
      // 120 pages is far past any real menu — the densest in the corpus is ~40 —
      // so the cap is unreachable by legitimate use and is announced rather than
      // applied silently. Truncating a real 200-page document without saying so
      // would be its own bug.
      const MAX_PAGES = 120;
      const effectivePages = Math.min(pageCount, MAX_PAGES);
      if (pageCount > MAX_PAGES) {
        if (opts.arrival)
          throw new HttpException(
            "This menu exceeds 120 pages. Divide it into smaller files; nothing was imported.",
            HttpStatus.PAYLOAD_TOO_LARGE,
          );
        this.logger.error(
          `Menu PDF reports ${pageCount} pages — refusing to parse beyond ${MAX_PAGES}. ` +
            `Importing the first ${MAX_PAGES} page(s) only; the rest are skipped.`,
        );
      }

      const chunks: string[] = [];
      for (let start = 0; start < effectivePages; start += PAGES_PER_CHUNK) {
        const end = Math.min(start + PAGES_PER_CHUNK, effectivePages);
        const out = await PDFDocument.create();
        const pages = await out.copyPages(
          doc,
          Array.from({ length: end - start }, (_, k) => start + k),
        );
        pages.forEach((p) => out.addPage(p));
        chunks.push(Buffer.from(await out.save()).toString("base64"));
        opts.ranges?.push({ first: start + 1, last: end });
      }

      if (pageCount > MAX_PAGES)
        opts.warnings?.push({
          kind: "page_cap",
          pages: { first: MAX_PAGES + 1, last: pageCount },
        });

      this.logger.log(
        `Menu PDF has ${pageCount} pages — split into ${chunks.length} chunk(s) ` +
          `of up to ${PAGES_PER_CHUNK} pages to stay under the output token cap`,
      );
      return chunks;
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      opts.ranges?.splice(0); // the whole file goes back, unsplit
      // An unsplittable PDF (encrypted, malformed) still deserves a shot at
      // single-request extraction — truncation handling downstream covers it.
      this.logger.warn(
        `Could not split menu PDF (${err?.message}) — sending as one request`,
      );
      return [base64];
    }
  }

  private detectMediaType(
    base64: string,
  ):
    | "image/jpeg"
    | "image/png"
    | "image/webp"
    | "image/gif"
    | "application/pdf" {
    if (base64.startsWith("JVBERi0")) return "application/pdf";
    if (base64.startsWith("/9j/")) return "image/jpeg";
    if (base64.startsWith("iVBORw")) return "image/png";
    if (base64.startsWith("UklGR")) return "image/webp";
    return "image/jpeg"; // safe default
  }

  private parseJsonResponse(text: string): WineExtractItem[] {
    return this.parseJsonResponseGraded(text).items;
  }

  /**
   * The same parse, plus HOW it ended.
   *
   * OD-59 / P3.0: `parseJsonResponse` returns `[]` for three different things —
   * a model that answered "no wines", a model that returned prose, and a model
   * that returned an object instead of an array. The comment at the call site
   * has always named this ambiguity as the historical bug; the doneability
   * verdict is the first consumer that has to act on the difference, and it
   * cannot recover it from an empty array after the fact.
   */
  private parseJsonResponseGraded(text: string): {
    items: WineExtractItem[];
    parseStatus:
      | "parsed_array"
      | "parsed_not_array"
      | "salvaged"
      | "unparseable";
  } {
    const cleaned = text.replace(/```(?:json)?\n?/g, "").trim();
    try {
      const parsed = JSON.parse(cleaned);
      if (!Array.isArray(parsed))
        return { items: [], parseStatus: "parsed_not_array" };
      return {
        items: this.keepNamedItems(parsed),
        parseStatus: "parsed_array",
      };
    } catch {
      // A truncated array is the common failure (output token cap), and it is
      // recoverable: every element before the cut is still well-formed JSON.
      // Returning those beats discarding a whole menu import.
      const salvaged = this.salvageTruncatedArray(cleaned);
      if (salvaged.length > 0) {
        this.logger.warn(
          `LLM JSON response was truncated — salvaged ${salvaged.length} complete item(s)`,
        );
        return { items: salvaged, parseStatus: "salvaged" };
      }
      this.logger.warn(
        `Failed to parse LLM JSON response: ${cleaned.slice(0, 200)}`,
      );
      return { items: [], parseStatus: "unparseable" };
    }
  }

  private keepNamedItems(parsed: unknown[]): WineExtractItem[] {
    return parsed.filter(
      (item: unknown): item is WineExtractItem =>
        typeof (item as any)?.name === "string" &&
        (item as any).name.length > 0,
    );
  }

  /**
   * Pull every complete `{...}` element out of a JSON array that was cut off
   * mid-write. Scans with a depth counter so nested objects stay intact, and
   * ignores braces inside string literals (wine names contain quotes and
   * escapes often enough to matter).
   */
  private salvageTruncatedArray(text: string): WineExtractItem[] {
    const start = text.indexOf("[");
    if (start === -1) return [];

    const items: unknown[] = [];
    let depth = 0;
    let objStart = -1;
    let inString = false;
    let escaped = false;

    for (let i = start + 1; i < text.length; i++) {
      const ch = text[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (ch === "{") {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0 && objStart !== -1) {
          try {
            items.push(JSON.parse(text.slice(objStart, i + 1)));
          } catch {
            // Skip an element we can't parse; keep collecting the rest.
          }
          objStart = -1;
        }
      }
    }
    return this.keepNamedItems(items);
  }
}

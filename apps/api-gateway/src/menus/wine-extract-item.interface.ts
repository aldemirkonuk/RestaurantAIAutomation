/**
 * The vocabulary `category` may hold, and the reason it is a closed list.
 *
 * `category` is not display copy: `menus.service.ts` persists it to
 * `menu_items.category` AND hands it to the library writer, which stores it as
 * `master_wine_library.data_enrichment.menu_category` — the second input to
 * `wine_classify_beverage_kind()`
 * (20260817060000_beverage_kind_classification.sql:85-101), which is what
 * decides `beverage_kind` and therefore which cellar register the line lands
 * in. Every member below is a word that classifier's own regexes recognise,
 * except `soft drink`, which it has no value for on purpose — see
 * `NAME_ONLY_REGISTERS` in cellar/cellar-registers.ts.
 *
 * Kept singular and lowercase because the classifier matches WHOLE WORDS:
 * `\m(...|red|...)\M` does not match "reds", so a section header copied
 * verbatim ("Reds by the Glass") would classify as `unknown` while "red"
 * classifies as wine. The prompt asks for the vocabulary member, not the
 * printed heading, for exactly that reason.
 */
export const MENU_CATEGORY_VOCABULARY = [
  "red",
  "white",
  "rose",
  "sparkling",
  "orange",
  "dessert",
  "fortified",
  "beer",
  "cider",
  "sake",
  "cocktail",
  "spirit",
  "whiskey",
  "soft drink",
  "non-alcoholic",
] as const;

export type MenuCategory = (typeof MENU_CATEGORY_VOCABULARY)[number];

export interface WineExtractItem {
  name: string;
  /** r111 menu-g3: the same line's name in a second printed language, exactly as printed. */
  name_alt?: string;
  producer?: string; // e.g. 'Chateau Margaux', 'Duckhorn' — required for reliable library matching
  /** One of MENU_CATEGORY_VOCABULARY. Drives beverage_kind — see above. */
  category?: string;
  vintage?: string; // e.g. '2019', '2020'
  region?: string; // e.g. 'Burgundy', 'Napa Valley'
  grape_variety?: string; // e.g. 'Pinot Noir', 'Chardonnay'
  by_glass_price?: number;
  bottle_price?: number;
  /**
   * The money the two prices above are printed in, as printed: an ISO code or
   * a mark ("₺", "€", "$"). Absent when the menu prints none. Read by
   * menus/menu-money.ts; nothing converts (r36 menu audit N1).
   */
  currency?: string;
  /** The same line's prices in each other money the menu prints ("₺450 / €12"). */
  also_priced?: Array<{ currency?: string; by_glass_price?: number; bottle_price?: number }>;
  raw_text?: string; // original text line from scan/csv
  // r108 menu-g10: the line's printed description, and the dietary or
  // allergen marks the menu PRINTS beside it (never inferred). A mark is kept
  // only when it appears in raw_text (parsers/printed-marks.ts).
  description?: string;
  printed_marks?: string[];
  // r109 menu-g3: every size the line prints, as printed. Shown beside the
  // line, never carried into a house price (parsers/printed-sizes.ts).
  sizes?: Array<{ label: string; ml?: number | null; price: number | string }>;
  // r112 menu-g2: the options and add-ons the line prints, as printed. Kept
  // only when on raw_text, never a house price (parsers/printed-options.ts).
  options?: Array<{ label: string; price?: number | string | null }>;
  // r110 menu-g1: what the reader says the line is. A 'dish' is mapped by
  // scan-parser readDishesOf to a kitchen line (kitchen_line true, category
  // a kitchen section, its one price in bottle_price); no kind is a drink.
  kind?: "drink" | "dish";
  // The dish's printed section heading, as the reader returned it.
  section?: string;
  // Set only by readDishesOf. The import honours it before its own test.
  kitchen_line?: boolean;
  // r110 menu-g4: the page the reader says the line is printed on, 1-based
  // within the document it was SENT (a chunk of a long PDF starts at 1).
  page?: number;
  // The line's page in the whole kept file, worked out by scan-parser
  // placeOnPage; null when not known. CSV and typed lines never set it.
  printed_page?: number | null;
}

/**
 * Why a scan read may hold fewer lines than the file (ADR 0213 #17).
 * `truncated`: the reply was cut off and could not be split further;
 * `chunk_failed`: a page range errored;
 * `page_cap`: pages past the 120-page cap were not sent (`pages` = the dropped range);
 * `unreadable_reply`: the model answered with something that is not a list of lines.
 * `ambiguous_price`: a sheet line whose price ("1,250") could be read two ways was refused, not guessed.
 * `size_price_unread`: `count` printed sizes had a price that did not read and were left off (r109 menu-g3).
 * `pages` (1-based) is null when no narrower range is known. Stored on
 * `restaurant_menus.read_warnings`.
 */
export interface MenuReadWarning {
  kind: "truncated" | "chunk_failed" | "page_cap" | "unreadable_reply" | "ambiguous_price" | "size_price_unread";
  pages: { first: number; last: number } | null;
  count?: number;
}

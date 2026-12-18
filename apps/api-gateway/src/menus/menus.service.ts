import { menuDueState, type MenuDue } from "./menu-due-state";
import { restoreArrivalEntry } from "../arrival/restore-entry";
import { readHouseThresholdMin } from "../inventory/house-par";
import * as crypto from "crypto";
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
  Optional,
  UnprocessableEntityException,
} from "@nestjs/common";
import { NotificationsService } from "../notifications/notifications.service";
import { MENU_CHANGED_TITLE, menuChangedBody } from "./menu-changed-note";
import { DatabaseService } from "../database/database.service";
import { readMenuPrice } from "./parsers/menu-price";
import {
  CsvParserService,
  type CsvRowIssue,
} from "./parsers/csv-parser.service";
import { MenuReadWaitingException, ScanParserService } from "./parsers/scan-parser.service";
import {
  REREAD_MAX_PAGES,
  REREAD_STALE_MS,
  newLinesOnly,
  onWholeFile,
  pagesIn,
  rereadRanges,
  warningsAfter,
  type PageRange,
  type RereadStatus,
} from "./menu-reread-pages";
import { pagesToOneFile } from "./parsers/pages-to-pdf";
import { fetchMenuLink, htmlToMenuText, MenuLinkRefused, XLSX_TYPE, type FetchedMenuLink } from "./menu-url-fetch";
import { WineSubmissionsService } from "../wines/wine-submissions.service";
import { ImportMenuDto, type MenuCadence } from "./dto/import-menu.dto";
import { AddMenuItemDto } from "./dto/add-menu-item.dto";
import { ReviewMenuItemDto } from "./dto/review-menu-item.dto";
import { UpdateOnboardingProgressDto } from "./dto/update-onboarding-progress.dto";
import { MenuReadWarning, WineExtractItem } from "./wine-extract-item.interface";
import { itemNeedsPencil } from "./pencil-rule";
import { flagReasonOf, isKitchenLine, lineForViewer, type LineView } from "./menu-line-view";
import { setLineSoldOut, type SoldOutReply } from "./menu-sold-out";
import { readProgressOf, readProgressWriter } from "./menu-read-progress";
import { compareTillPrices, readTill, TILL_CACHE_MS, tillPrices, type TillPrices, type TillReads } from "./till-price-check";
import { tillPricesIntoDraft, type TillDraftReply } from "./till-price-draft";
import { COVER_WINDOW_DAYS, readTillCoverage, tillCoverage, type TillCoverage } from "./till-coverage";
import { keepPrintedOptions, moneyOfMark, type PrintedOption } from "./parsers/printed-options";
import { kindNoun, matchHouseGoods } from "./house-good-match";
import { repriceIntoDraft, type RepriceReply } from "./menu-reprice";
import { menuDiff, type MenuDiff } from "./menu-diff";
import { keepDescription, keepPrintedMarks } from "./parsers/printed-marks";
import { copyIntoDraft, houseDayWords } from "./menu-copy";
import { keepPrintedSizes, type PrintedSize } from "./parsers/printed-sizes";
import { planMisreads, type MisreadPrice } from "./price-misread";
import { replaceSections } from "./menu-replace-sections";
import {
  setHouseMenuPrice,
  setHouseMenuPrices,
  type HeldKind,
  type HousePriceOutcome,
} from "../pricing/house-menu-price";
import { readOpenLocks, readPeople, type OpenLock } from "../pricing/price-locks";
import { byPrintedOrder } from "./current-menu-lines";
import { readMarginInputs } from "../pricing/margin-advice.service";
import { planLineMargin, type KindMargin } from "./plan-margin";
import {
  GMAIL_READ_SCOPE,
  HOUSE_INBOX_FLAG,
} from "../communications/inbox/house-inbox-flag";
import {
  FEATURE_FLAGS_TABLE,
  SETTINGS_ROW_FLAG_NAME,
} from "../settings/feature-flag-registry";
import { houseMembersInRoles } from "../common/tenant/live-membership";

const FREE_TIER_MANUAL_LIMIT = 25;

/** A kept menu is named for how it was read and the date the person gave, so two reads are told apart (r102 menu-func-5). */
function versionName(method: string, menuDate: { date: string; precision: "day" | "month" } | null): string {
  const how = method === "scan" ? "a photo or PDF" : method === "csv" ? "a spreadsheet" : "typed lines";
  const when = menuDate ? (menuDate.precision === "month" ? menuDate.date.slice(0, 7) : menuDate.date) : null;
  return when ? `Menu from ${how}, ${when}` : `Menu from ${how}`;
}
/** A web page's visible text, kept as the read's source (DD-r108-66). */
const PAGE_TEXT_SOURCE = { mime: "text/plain", ext: "txt" };
/** Below this many characters a page shows no menu a reader can see. */
const MIN_PAGE_TEXT = 20;
export const THIN_PAGE_REFUSAL = "That page shows no menu text a reader can see; try the PDF or a photo of the menu.";
/** A link read (DD-r108-66): where the bytes came from, and the page's text when it was a web page. */
interface LinkRead {
  url: string;
  text?: string;
}
/** The private bucket the gateway already keeps original bytes in (document intake). */
const SOURCE_BUCKET = "vendor-attachments";
/** How long a link to a kept menu source lives. */
const SOURCE_URL_SECONDS = 300;
/** PostgREST's max_rows (supabase/config.toml): a page never holds more. */
const PAGE_ROWS = 1000;
/** The grouped live-line count is not on this database yet (code ahead of the migration). */
const LIVE_COUNTS_NOT_DEPLOYED = new Set(["PGRST202", "42883"]);
/** Wines whose price history is read in one query. */
const HISTORY_ID_CHUNK = 200;
/**
 * Wine ids per `.in()` read of the house's rows (menu proposal 2e). Each id is
 * 36 characters in the query string, so 150 keep a request well under URL
 * limits, and one row per house and wine keeps every chunk far below PAGE_ROWS.
 */
const WINE_ID_CHUNK = 150;

const PRICE_FIELDS = new Set(["by_glass_price", "bottle_price"]);

interface ResolvedItem {
  item: WineExtractItem;
  masterWineId: string | null;
  matched: boolean;
  libraryTier: number | null;
  /** Best library-match score, 0-100. See LibraryResolutionResult. */
  confidence: number | null;
  /** The house's own good this line named (house-good-match.ts); never sent to the library. */
  houseItemId?: string | null;
  /** Two or more of the house's goods fit the line: none was guessed. */
  houseCandidates?: HouseCandidate[];
}

interface HouseCandidate {
  inventoryItemId: string;
  name: string;
  kind: string | null;
}

interface InsertedMenuItem {
  id: string;
  wine_library_id: string | null;
  // The house's own good, when the line named it (a good whose row names no
  // library wine, a house gin say, is carried by this link alone).
  inventory_item_id?: string | null;
  name: string;
  // The menu's own prices: ADR 0193 carries them to the house's price. Dated
  // by the moment the menu was CHOSEN (round 3, L11), never by the line.
  by_glass_price?: number | string | null;
  bottle_price?: number | string | null;
  created_at?: string | null;
  producer?: string | null;
  vintage?: string | null;
  // What decides a kitchen line (menu-line-view.ts isKitchenLine). A line read
  // through readLines already says `kitchen_line`, decided on the full row
  // before its raw line was withheld; a freshly inserted line is decided here.
  category?: string | null;
  raw_extracted_text?: string | null;
  region?: string | null;
  grape_variety?: string | null;
  kitchen_line?: boolean;
}

/**
 * Whether a menu line is a kitchen line (a dish, not a drink). The view's
 * `kitchen_line` when the line carries it, else the same test on the row. A
 * kitchen line stays on the menu, and it is never carried to the house: no
 * inventory row, no house price, no stock. Before this, the split was shown
 * and nowhere enforced, so "Tiramisu 9" under Desserts became a bottle at 9.00
 * when its menu was made current.
 */
export function isKitchenItem(line: InsertedMenuItem): boolean {
  if (typeof line.kitchen_line === "boolean") return line.kitchen_line;
  return isKitchenLine(line.category, line.raw_extracted_text, line as unknown as Record<string, unknown>);
}

/**
 * How a carry is dated and which menu it names (ADR 0193 round 3, L11). A
 * chosen menu passes the moment of the choice (`made_current_at`); a line
 * added to the current menu passes null, which the writer reads as now.
 */
interface CarryDating {
  effectiveFrom: string | null;
  menuId: string | null;
}

/** The price flags a line can carry (founder answers 3 and 4). */
type PriceFlag = "blank_kept_last_known" | "blank_no_house_price";

/**
 * What choosing a menu WOULD do, per line and per kind (ADR 0193 round 3,
 * L13) -- the section the founder asked for ("add a section to that where you
 * can lock price"), shown before an owner or manager confirms:
 *   change              the house price becomes the menu's
 *   unchanged           it already is
 *   held_by_lock        a lock holds the house price; the menu's is not applied
 *   blank_kept          the line shows no price; the house keeps its own (flagged)
 *   blank_never_priced  the line shows no price and the house has none either
 *   not_linked          the line matched no wine, so there is no house price
 *   new_wine            the house has no row for this wine yet; it is added with the menu's price
 */
export type PlanResult =
  | "change"
  | "unchanged"
  | "held_by_lock"
  | "blank_kept"
  | "blank_never_priced"
  | "not_linked"
  | "new_wine";

export interface PlanPerson {
  userId: string | null;
  name: string | null;
}

export interface PlanKind {
  kind: "bottle" | "glass";
  menuPrice: number | null;
  housePrice: number | null;
  result: PlanResult;
  /**
   * For a price this choice would replace: who last CHANGED this kind, when, and
   * from where. `cleared` is true when that change took the price away (the
   * house holds none now because that person cleared it). Null only when no
   * history row ever held a price for this kind.
   */
  lastSet: { by: PlanPerson; at: string | null; source: string | null; cleared: boolean } | null;
  /**
   * A person set this wine's price (by hand, or by accepting advice) AFTER this
   * menu was read. The founder, 2026-09-21, confirming L11 verbatim: "The menu
   * sets it, locks keep" -- so the chosen menu replaces it, and the plan lists
   * it FIRST, with who and when, beside its Keep switch. Read from the open
   * version row, which carries both kinds of the wine: a glass edit marks the
   * bottle too (listed first when it need not be, never the other way round).
   */
  setAfterRead: boolean;
  /** The lock that holds this kind, when one does. */
  lock: { lockId: string; lockedPrice: number; lockedBy: PlanPerson; lockedAt: string } | null;
  /**
   * r109 menu-g4: the margin at the house's price now and at this menu's,
   * against the house's target (plan-margin.ts). Null for anyone but an owner
   * or a manager, for a wine the house has no row for, and when the costs
   * could not be read (the plan's marginReason says so). Never in the fingerprint.
   */
  margin?: KindMargin | null;
}

export interface PlanLine {
  menuItemId: string;
  /** As the menu reads. */
  name: string;
  /** The line's section as read or set (red, cocktail, beer…): the plan names a line by its kind. */
  category: string | null;
  producer: string | null;
  vintage: string | null;
  wineLibraryId: string | null;
  inventoryId: string | null;
  /** The house's own row for this wine, beside the line as read (L18). */
  house: { wineName: string | null; vintage: number | null; active: boolean } | null;
  bottle: PlanKind;
  glass: PlanKind;
  /** The flag the line will carry once this menu is current. */
  flag: PriceFlag | null;
  /** A locked wine that was not on the menu being replaced comes back with this one (L18). */
  returned: boolean;
  /** Both vintages are years and they differ: look before trusting the link (L18). */
  vintageMismatch: boolean;
}

export interface DormantLock {
  lockId: string;
  inventoryId: string;
  kind: "bottle" | "glass";
  lockedPrice: number;
  lockedBy: PlanPerson;
  lockedAt: string;
  wineName: string | null;
  active: boolean | null;
}

/**
 * A line on the menu being replaced that this menu does not carry (2d, "not on
 * this file"). Shown, never acted on: choosing this menu leaves its wine, its
 * house row and its prices exactly as they are (ADR 0193 L12, "Silence changes
 * nothing"), and a lock on it stays (L16).
 */
export interface NotOnThisFile {
  /** The line on the menu being replaced. */
  menuItemId: string;
  name: string;
  producer: string | null;
  vintage: string | null;
  wineLibraryId: string | null;
  /** The house's own row for this wine, when it has one. */
  inventoryId: string | null;
  /** The house's prices now, which stay. */
  bottle: number | null;
  glass: number | null;
  /** Kinds an open lock holds; they stay locked. */
  locked: Array<"bottle" | "glass">;
  /** False when the house's row is deleted or inactive (it no longer sells it); null with no row. */
  active: boolean | null;
}

/**
 * A name folded for "is it on the other file": case, accents, spacing and the
 * Turkish dotted/dotless i, so "RAKI" and "Rakı" are one name.
 */
export function foldMenuName(name: unknown): string {
  return String(name ?? "")
    .replace(/[İIı]/g, "i")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The longest second name a line keeps (menu_items_printed_name_alt_len). */
export const NAME_ALT_MAX = 200;

/**
 * The second printed name a read line keeps (r111 menu-g3): the reader's
 * name_alt, trimmed, only when it is text, at most NAME_ALT_MAX characters,
 * and not the same name as `name` once folded (case, Turkish I, accents,
 * spaces). Never split out of the name and never swapped with it: a name
 * "Pinot Gris / Grigio" with no name_alt keeps none.
 */
export function keepNameAlt(name: unknown, alt: unknown): string | null {
  if (typeof alt !== "string") return null;
  const kept = alt.replace(/\s+/g, " ").trim();
  if (!kept || kept.length > NAME_ALT_MAX) return null;
  return foldMenuName(kept) === foldMenuName(name) ? null : kept;
}

export interface MenuPlan {
  menuId: string;
  /** Whether this menu is already the current one (choosing it again changes nothing). */
  current: boolean;
  /** When this menu was read (a legacy menu: when its row was made); null when neither is recorded. */
  readAt: string | null;
  generatedAt: string;
  /**
   * The plan's decisive content, hashed. `POST make-current` requires it and
   * refuses (409, nothing changed) when the plan it recomputes differs (L13).
   */
  fingerprint: string;
  lines: PlanLine[];
  /** Per kind, bottle and glass together. */
  counts: Record<PlanResult, number>;
  /** Every open lock whose wine is NOT on this menu: kept, dormant, never released by the choice (L16, L17). */
  dormantLocks: DormantLock[];
  /** Whether the people named in the plan could be named (L25). */
  namesReadable: boolean;
  namesReason: string | null;
  /**
   * r109 menu-g4: why the margins are not shown to an owner or manager (the
   * costs or targets could not be read); null when they are, or when the
   * reader may not see margin at all.
   */
  marginReason?: string | null;
  /** The house's IANA zone, for saying its dates on its clock (never part of the fingerprint). */
  timezone?: string | null;
  /** Why there is no zone to say them in: not set, not a zone, or not readable. */
  timezoneReason?: string | null;
  /**
   * Lines set aside as kitchen lines: they stay on the menu and are carried
   * nowhere (no wine, price or stock). Not in `lines` or `counts`.
   */
  kitchenLines: Array<{ menuItemId: string; name: string }>;
  /**
   * Wines on the menu being replaced that this menu does not carry. Display
   * only: they keep their price and their row (L12). Empty when this menu is
   * already current or no menu is being replaced.
   */
  notOnThisFile: NotOnThisFile[];
  /**
   * What this menu changes for the dishes against the menu it replaces (r111
   * menu-g2): price was -> now, new on the menu, not on this menu, and the
   * lines that could not be compared. Said, never decided: it is NOT in the
   * fingerprint. Null when no menu is being replaced (none current, or this
   * one already is).
   */
  kitchenChanges: MenuDiff | null;
  /**
   * r115 menu-g1: prices on this menu that look misread (a decimal point read
   * in the wrong place, or 3 times or more from the house's price now; for a
   * dish, from the current menu's). Said FIRST, never decided: added after the
   * fingerprint, so it never refuses a make-current (price-misread.ts).
   */
  misread?: MisreadPrice[];
}

/**
 * The zone a house's menu dates are said in, or why there is none (menu r21:
 * the founder's goal is "dates in the house time zone"; until now /menu named
 * a read by the clock of whatever device looked at it, so a house in Istanbul
 * read from a laptop in Detroit was told its 06:05 menu was read 22:05 the
 * day before). Never a default: a missing zone is said, and the page falls
 * back to the device's clock saying so (ADR 0067; venueTime.ts rule 2).
 */
export function houseZoneOf(
  raw: unknown,
  readError: string | null,
): { timezone: string | null; timezoneReason: string | null } {
  if (readError !== null) return { timezone: null, timezoneReason: `the house's time zone could not be read (${readError})` };
  if (typeof raw !== "string" || raw.trim() === "") return { timezone: null, timezoneReason: "the house has no time zone set" };
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw.trim() });
  } catch {
    return { timezone: null, timezoneReason: `the house's time zone "${raw}" is not one this page knows` };
  }
  return { timezone: raw.trim(), timezoneReason: null };
}

function emptyPlanCounts(): Record<PlanResult, number> {
  return {
    change: 0,
    unchanged: 0,
    held_by_lock: 0,
    blank_kept: 0,
    blank_never_priced: 0,
    not_linked: 0,
    new_wine: 0,
  };
}

/** A menu line's price as a number, or null (blank, malformed or negative). */
function linePrice(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A four-digit year out of a vintage as the menu reads it, or null ("NV", blank, anything else). */
function yearOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isInteger(v) && v >= 1800 && v <= 2200) return v;
  const m = /\b(1[89]\d{2}|2[01]\d{2})\b/.exec(String(v ?? ""));
  return m ? Number(m[1]) : null;
}

/**
 * Only a finished read has a plan or can be made current (the table says the
 * same: restaurant_menus_only_a_finished_read_is_current). 409, nothing changed.
 */
function assertReadFinished(row: Record<string, unknown>): void {
  const state = (row.read_state as string | undefined) ?? "done";
  if (state === "reading") {
    throw new ConflictException("This menu is still being read. Its plan can be shown once the read is done; nothing was changed.");
  }
  if (state === "failed") {
    const why = typeof row.read_failure === "string" ? ` ${row.read_failure}` : "";
    throw new ConflictException(`This read failed, so it has no lines to make current.${why}`);
  }
}

/** A failed read that was taken off the list: archived, and never current. The list leaves it out. */
function isRemovedFailedRead(row: Record<string, unknown>): boolean {
  return row.status === "archived" && row.read_state === "failed" && !row.made_current_at;
}

/** When a kept menu was read: `extracted_at`, or, for a menu read before menus were kept, when its row was made. */
function readMomentOf(row: Record<string, unknown>): string | null {
  const at = row.extracted_at ?? row.created_at ?? null;
  return typeof at === "string" && at !== "" ? at : null;
}

/**
 * A price a PERSON set (`manual`: typed on /inventory, or a lock changed or
 * moved; `agent_accepted`: advice accepted) after the menu was read -- the case the founder's L11
 * confirmation names ("The menu sets it, locks keep"): the chosen menu replaces
 * it, and the plan lists it first with who and when. A price another menu set
 * (`import`) is not a person's, and an unknown moment on either side is not
 * "after".
 */
function setByAPersonAfter(
  set: { at: string | null; source: string | null; reason?: string | null; menuId?: string | null },
  readAt: string | null,
  planMenuId: string,
): boolean {
  if (set.source !== "manual" && set.source !== "agent_accepted" && !correctedOnAnotherMenu(set, planMenuId)) return false;
  if (!set.at || !readAt) return false;
  const a = Date.parse(set.at);
  const r = Date.parse(readAt);
  return Number.isFinite(a) && Number.isFinite(r) && a > r;
}

/** The reason a menu line's price correction writes to the house's price history (reviewMenuItem). */
export const MENU_LINE_CORRECTED = "menu line corrected";

/**
 * r109 menu-g5: a price a person CORRECTED on a line of another menu (the
 * current one, as a rule) is a person's act, though the history says
 * 'import' because a menu line set it (ADR 0193). Without this, a price
 * corrected on the current menu after it was copied into a draft read as a
 * menu's own price, and making the draft current reverted it as an ordinary
 * change. Another menu made current is still not a person's (L11): its carry
 * writes no correction reason.
 */
function correctedOnAnotherMenu(set: { source: string | null; reason?: string | null; menuId?: string | null }, planMenuId: string): boolean {
  return (
    set.source === "import" &&
    typeof set.reason === "string" &&
    set.reason.startsWith(MENU_LINE_CORRECTED) &&
    set.menuId !== planMenuId
  );
}

/**
 * One kept menu (ADR 0193, menu versions). `status` active = the current menu,
 * draft = read and kept but never chosen, archived = was current once;
 * `retiredAt` says until when. Legacy rows (read before menus were kept) have
 * `extractedAt: null`, and every field they never recorded is null, never a
 * guess.
 */
export interface MenuVersion {
  menuId: string;
  name: string | null;
  status: "active" | "draft" | "archived" | string;
  current: boolean;
  cadence: MenuCadence | null;
  menuDate: string | null;
  menuDatePrecision: "day" | "month" | null;
  sourceMethod: "scan" | "csv" | "manual" | null;
  source: { kept: boolean; mime: string | null; bytes: number | null; failure: string | null };
  linesExtracted: number | null;
  /** null = read before this was recorded. */
  readWarnings: MenuReadWarning[] | null;
  /**
   * Where a read stands (founder 2026-11-07, "Background job"): reading,
   * done, or failed with `readFailure` saying why. Every menu read before
   * reads were backgrounded is done.
   */
  readState: MenuReadState;
  readFailure: string | null;
  extractedAt: string | null;
  extractedBy: { userId: string; name: string | null } | null;
  madeCurrentAt: string | null;
  madeCurrentBy: { userId: string; name: string | null } | null;
  retiredAt: string | null;
  retiredBy: { userId: string; name: string | null } | null;
  createdAt: string | null;
  /**
   * The host of the link this menu was read from (r114 menu-g1), null when it was not read from
   * a link or the column is not there yet. Only the host: the link stays on the gateway.
   */
  sourceHost: string | null;
}

export type MenuReadState = "reading" | "done" | "failed";

/** What a background scan that found no line ends with (kept as its failure). */
const EMPTY_SCAN_FAILED =
  "No line could be read from this file. The file is kept with this read; nothing else changed. Try a clearer photo or the PDF itself.";

/** What a read the server stopped hearing from ends with (the lazy sweep). */
const STOPPED_READ_FAILED =
  "The read stopped before it finished (the server restarted, or the read ran past half an hour). The file is kept; send it again.";

/** A read still `reading` after this long is no longer being read by anyone. */
const READ_STALE_MS = 30 * 60 * 1000;

/**
 * Who hears that a long read ended (DD-r108-18): the house's owners and
 * managers, who choose whether a read becomes the current menu. Staff do not.
 */
const READ_ENDED_AUDIENCE = ["owner", "manager"] as const;

/** The bell row for a read that ended. A failed one carries no figure. */
export function readEndedNote(outcome: { state: "done"; lines: number } | { state: "failed" }): {
  title: string;
  message: string;
} {
  if (outcome.state === "failed") {
    return {
      title: "The menu you sent could not be read",
      message: "No line from it was kept and no price changed. The Menu page says why, and you can send it again there.",
    };
  }
  const lines = outcome.lines === 1 ? "1 line was read" : `${outcome.lines} lines were read`;
  return {
    title: "The menu you sent is read",
    message: `${lines}. No price has changed yet: look them over on the Menu page, then choose whether it becomes the current menu.`,
  };
}

/** What `POST /menus/import` says when a read finds no line (422, nothing kept). */
const EMPTY_READ_REFUSAL: Record<string, string> = {
  scan: "No line could be read from this file, so no menu was kept. Try a clearer photo or the PDF itself.",
  csv: "No line could be read from this file, so no menu was kept. Check that one column names each dish or drink (Name, Dish, Wine, Ad, Yemek).",
  manual: "No line was given, so no menu was kept.",
};

/** The labels a read is kept with; a reopened read must fit them (`sameFileRead`). */
interface ReadLabels {
  cadence: MenuCadence | null;
  menuDate: { date: string; precision: "day" | "month" } | null;
}

/**
 * The insert of a `reading` version met another read of the same file and
 * labels still under way (uq_restaurant_menus_one_read_of_a_file_at_a_time).
 */
class SameFileReading extends Error {
  constructor() {
    super("the same file is already being read for this house");
    this.name = "SameFileReading";
  }
}

/** What `POST /menus/import` answers, and what a finished background read keeps (`read_reply`). */
export interface MenuImportReply {
  menuId: string;
  /** Always false for a new read; a reopened read says whether it is current now. */
  current: boolean;
  /** A scan still being read: poll `GET /menu-versions/:menuId/read`. */
  reading?: true;
  /** The same bytes were read before: this is that read, not a new one. */
  reopened?: { readAt: string | null };
  /** How many photos the upload joined into this one menu. */
  pages?: number;
  itemsExtracted: number;
  submissionsCreated: number;
  items: MenuImportReviewItem[];
  source: { kept: boolean; failure: string | null };
  warnings: MenuReadWarning[];
  /** Rows a file read could not take whole, and why (a price left blank, a line with no name). */
  notes?: CsvRowIssue[];
}

/** A sentence this re-read wrote for the house itself; it alone is passed through to the reply. Any other error is logged, not said. */
class RereadSaid extends Error {}

/** The sentence a failed background read is kept with. A refusal keeps its own words. */
function failureWords(err: unknown): string {
  if (err instanceof HttpException) {
    const body = err.getResponse() as unknown;
    const msg =
      typeof body === "string"
        ? body
        : Array.isArray((body as { message?: unknown })?.message)
          ? ((body as { message: string[] }).message).join(" ")
          : (body as { message?: unknown })?.message;
    if (typeof msg === "string" && msg.trim() !== "") return msg.trim();
  }
  const m = (err as Error)?.message;
  return `The read stopped with an error, and nothing from it was kept but the file: ${m && m.trim() !== "" ? m.trim() : "no reason was given"}.`;
}

/**
 * Why a menu's file was not kept, in the house's words. The storage error
 * itself ("name resolution failed", a bucket name) goes to the log: it is the
 * operator's to fix, and the house can do nothing with it.
 */
export const SOURCE_NOT_TAKEN = "the file store did not take it";

const VERSION_SELECT =
  "id, name, status, cadence, menu_date, menu_date_precision, source_method, source_path, source_mime, source_bytes, source_failure, source_url, lines_extracted, read_warnings, read_state, read_failure, extracted_at, extracted_by, made_current_at, made_current_by, retired_at, retired_by, created_at";

/**
 * The same list without `read_warnings` or `source_url`: a gateway that is
 * deployed before the migrations that add them (#776; 20280116000000) still
 * shows the house's menus. The lines' notes read as unknown (null), never as
 * "none", and no row offers to check its link again.
 */
const VERSION_SELECT_WITHOUT_LINK = VERSION_SELECT.replace(" source_url,", "");
const VERSION_SELECT_WITHOUT_WARNINGS = VERSION_SELECT_WITHOUT_LINK.replace(" read_warnings,", "");

/** What the house is told when the kept menus cannot be read; the cause rides in `detail`. */
export const MENUS_UNREADABLE = "The menus could not be read just now. Try again.";

function lacksReadWarnings(error: { code?: string; message?: string }): boolean {
  return error.code === "42703" && /read_warnings|source_url/.test(String(error.message ?? ""));
}

/** The host a kept link names, for the "Check <host> again" button; the link itself never leaves the gateway. */
export function sourceHostOf(url: unknown): string | null {
  if (typeof url !== "string" || url.trim() === "") return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

/** A Google sheet link whose answer is a web page: it is not published (r114 menu-g2). */
export const SHEET_NOT_PUBLISHED =
  "This sheet is not published to the web. In Sheets: File, Share, Publish to web, CSV, then paste that link.";

/** A CSV whose letters do not decode in the charset it states (UTF-8 when none). */
export const SHEET_LETTERS_UNREADABLE = "The sheet's letters could not be read; save it as UTF-8 CSV.";

/** A published sheet's web page ("Publish to web, Web page"): a server-rendered table, read as page text. */
function isPublishedSheetPage(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.hostname === "docs.google.com" && /^\/spreadsheets\/d\/e\/[^/]+\/pub(html)?\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

function isGoogleSheetLink(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.hostname === "docs.google.com" && u.pathname.startsWith("/spreadsheets/");
  } catch {
    return false;
  }
}

/** A menu with no kept link cannot be checked again (POST /menu-versions/:id/read-link-again). */
export const NOT_FROM_A_LINK = "This menu was not read from a link.";

/**
 * A failed read of the kept menus is said in plain words. The database's own
 * sentence (column names and all) is not the message; it rides in `detail` for
 * the page's "Details" fold.
 */
function menusUnreadable(error: { message?: string }): InternalServerErrorException {
  return new InternalServerErrorException({
    statusCode: 500,
    error: "Internal Server Error",
    message: MENUS_UNREADABLE,
    detail: `The house's menus could not be read: ${error.message ?? "no reason was given"}`,
  });
}

/**
 * The columns every line read asks for. `raw_extracted_text` is read so
 * `lineForViewer` (menu-line-view.ts) can say `kitchen_line`; it leaves this
 * read only when the caller's view allows it (`MenuVersionsController.one`,
 * for a role that sees money and suppliers). A CSV line is the whole row
 * (csv-parser.service.ts, `raw_text`), cost and supplier cells included, and no header
 * is kept to tell them apart. Other paths still carry the same text: the
 * import's reply and the kept source file (tech-debt.d, this branch's entries).
 */
export const LINE_SELECT =
  "id, name, producer, category, vintage, region, country, grape_variety, by_glass_price, bottle_price, wine_library_id, inventory_item_id, source, status, review_notes, price_flag, price_flag_note, raw_extracted_text, created_at, line_no, description, printed_marks, printed_sizes, printed_page, printed_name_alt, sold_out_until, printed_options";

/** The kinds of file a menu read keeps, sniffed from the bytes, never trusted from a name. */
function sniffMime(bytes: Buffer): { mime: string; ext: string } {
  if (bytes.subarray(0, 4).toString("latin1") === "%PDF") return { mime: "application/pdf", ext: "pdf" };
  if (bytes[0] === 0x89 && bytes.subarray(1, 4).toString("latin1") === "PNG") return { mime: "image/png", ext: "png" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { mime: "image/jpeg", ext: "jpg" };
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP")
    return { mime: "image/webp", ext: "webp" };
  if (bytes.subarray(0, 3).toString("latin1") === "GIF") return { mime: "image/gif", ext: "gif" };
  if (bytes[0] === 0x50 && bytes[1] === 0x4b)
    return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" };
  return { mime: "application/octet-stream", ext: "bin" };
}

/**
 * A price a person typed for a menu line, as a number, or why it is not one.
 *
 * ONE reader for every price a house gives us: menu-price.ts (`readMenuPrice`,
 * ADR 0020), the one the CSV import uses. Menu r21 (2026-11-13) fixed the
 * correction route reading "45,50" as 4550.00 with a reader of its own; r107
 * (menu-r107-1) drops that second reader so the route and a file can never
 * disagree about the same text. This adds only what a typed box needs on top:
 *   - a currency mark at either end is dropped (45 TL, $70, ₺ 1 250);
 *   - only digits and the two marks may remain, so a minus or a letter is
 *     refused (`readMenuPrice` finds the digits in "-5" and would read 5);
 *   - "1.250" / "1,250" read two ways and are refused with both readings
 *     named: a price is never guessed;
 *   - a space inside the number ("1 250") is refused in those words: the r21
 *     reader took it as 1250, the one reader does not read it (DD-r108-16).
 */
function typedMenuPrice(raw: string): { value: number } | { refused: string } {
  const typed = String(raw ?? "");
  const s = typed
    .trim()
    .replace(/^(?:[₺$€£]|TL|TRY|USD|EUR|GBP)/i, "")
    .replace(/(?:[₺$€£]|TL|TRY|USD|EUR|GBP)$/i, "")
    .trim();
  const not = (why: string) => ({ refused: `"${typed}" is not a price: ${why}. Nothing was changed.` });
  if (s === "") return not("there is no number in it");
  // r55 (#1774): a minus in front is said as below zero, never read as its amount.
  if (/^[-\u2212]/.test(s)) return not("it is below zero; a price is an amount of 0 or more");
  if (!/^\d[\d.,\s]*$/.test(s)) return not("a price is written in digits, with no minus, no letters and at most one decimal mark");
  // A space inside a price is not read (the r21 reader took "1 250" as 1250; the one reader names two readings,
  // which is not what a space is). Refuse with what is true, never guess.
  if (/\d\s+\d/.test(s)) return not("a space inside a price is not read; write 1250 or 1,250.00");
  const read = readMenuPrice(s);
  // Money has at most two decimals: "1.250,505" is not a price, whatever the file reader would make of it.
  if (read.amount !== null) return /\.\d{3,}/.test(String(read.amount)) ? not("a price has at most two decimals") : { value: read.amount };
  if (read.reason === "two_readings") {
    const m = /^(\d{1,3})[.,](\d{3})$/.exec(s);
    if (m) {
      const whole = `${m[1]}${m[2]}`;
      const small = String(Number(`${m[1]}.${m[2]}`));
      return { refused: `"${typed}" reads two ways: it could be ${whole} or ${small}; write it as ${whole} or ${small}. Nothing was changed.` };
    }
    return { refused: `"${typed}" reads two ways. Write one price, as 1250 or 1,250.00. Nothing was changed.` };
  }
  // r55 (#1774): a price the column cannot hold is said, never a database 500 or a silent rounding.
  if (read.reason === "too_large") return not("it is too large for a price; the most a price can be is 99,999,999.99");
  if (read.reason === "too_precise") return not("it has more than two decimal places; a price has at most two");
  return not("its marks do not read as one amount");
}

/** A `YYYY-MM-DD` or `YYYY-MM` that is a real date, as the stored date and its precision. */
export function parseMenuDate(
  raw: string | null | undefined,
): { date: string; precision: "day" | "month" } | null {
  // null as well: @IsOptional() admits it, and "no date" is not a malformed one.
  if (raw === undefined || raw === null) return null;
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(raw);
  if (!m) throw new BadRequestException("menuDate is a day (YYYY-MM-DD) or a month (YYYY-MM). Nothing was read.");
  const day = m[3] ?? "01";
  const d = new Date(`${m[1]}-${m[2]}-${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== `${m[1]}-${m[2]}-${day}`) {
    throw new BadRequestException(`${raw} is not a date on the calendar. Nothing was read.`);
  }
  return { date: `${m[1]}-${m[2]}-${day}`, precision: m[3] ? "day" : "month" };
}

/**
 * What happened to the house's own price when a menu line was written or
 * corrected (ADR 0193). Said per line, because a menu import that silently
 * dropped a price is the defect this build closes:
 *   changed    the house price now matches the menu line
 *   unchanged  it already did
 *   stale      a newer price is in effect (a manager set one after this line
 *              was dated); the menu line keeps its own price, the house's
 *              later price stands
 *   no_price   the line carries no price, so nothing was written
 *   not_linked the line has no inventory row, so there is no house price
 *   not_current the line's menu is not the current menu, so it does not set
 *              the house's price (ADR 0193, menu versions: a menu read is kept,
 *              and its prices reach the house when an owner or manager makes
 *              it current)
 *   failed     the write was refused or failed; `priceSyncError` says why
 *
 *   locked     every kind the line names is held by a price lock (ADR 0193
 *              round 3); a line that changed one kind while another was
 *              held says "changed" AND names the held kind in `priceHeld`
 *
 * Separately, `priceFlag` says a line was FLAGGED: its menu price was blank
 * for a price the house already has, so the house kept its last known price
 * (founder, 2026-09-21, answer 3), or it shows no price at all for a wine the
 * house has no price for either (round 6c answer 4, "Flag it").
 */
export type MenuPriceSync =
  | HousePriceOutcome
  | "no_price"
  | "not_linked"
  | "not_current"
  | "kitchen_line"
  | "failed";

/** What one line did to the house price, and whether it was flagged. */
interface PriceSyncEntry {
  outcome: MenuPriceSync;
  error: string | null;
  flag: PriceFlag | null;
  flagNote: string | null;
  /** Every kind a price lock held (L5): never dropped from what is said. */
  held: HeldKind[];
  /** Set when the flag itself could not be written on the line. */
  flagError?: string;
}

/** What one line will write, and the flag it carries, decided BEFORE the write. */
interface CarryPlan {
  bottle: number | null;
  glass: number | null;
  flag: PriceFlag | null;
  flagNote: string | null;
}

/**
 * One linked menu line's prices onto the house's own (see carryMenuPrice for
 * the founder's rules): the prices it names, and its flag against the house's
 * price just before this line is written.
 */
function carryPlanOf(
  item: InsertedMenuItem,
  house: { bottle: number | string | null; glass: number | string | null },
  // The good's kind, for the sentence: a gin is not "this wine" (r21, D4).
  kind: string | null = null,
): CarryPlan {
  const price = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const bottle = price(item.bottle_price);
  const glass = price(item.by_glass_price);
  const knownBottle = price(house.bottle);
  const knownGlass = price(house.glass);
  const kept: string[] = [];
  if (bottle === null && knownBottle !== null) kept.push(`bottle price ${knownBottle.toFixed(2)}`);
  if (glass === null && knownGlass !== null) kept.push(`glass price ${knownGlass.toFixed(2)}`);
  const noPriceAnywhere =
    bottle === null && glass === null && knownBottle === null && knownGlass === null;
  const flag: PriceFlag | null =
    kept.length > 0 ? "blank_kept_last_known" : noPriceAnywhere ? "blank_no_house_price" : null;
  // Past tense on purpose (last-call review, 2026-09-21): the note stays on
  // the line after a manager changes the price on Inventory, so it states
  // what was kept when the line was carried -- true forever -- not what the
  // house "keeps" now, which the first price change would make false.
  const flagNote =
    kept.length > 0
      ? `The menu line shows no ${kept.map((k) => k.split(" ")[0]).join(" or ")} price, so the house kept the ${kept.join(" and ")} it already had. A manager can change it on Inventory, under Your price.`
      : noPriceAnywhere
        ? `The menu line shows no price, and the house had no price for this ${kindNoun(kind)} either, so it stands on the menu unpriced. A manager can set one on Inventory, under Your price.`
        : null;
  return { bottle, glass, flag, flagNote };
}

export interface MenuImportReviewItem {
  menuItemId: string;
  inventoryItemId?: string | null;
  inventoryCreated?: boolean;
  submissionId: string | null;
  name: string;
  producer: string | null;
  category: string | null;
  vintage: string | null;
  region: string | null;
  grapeVariety: string | null;
  /** r111 menu-g3: the line's name in a second printed language, as kept; null when none. */
  nameAlt?: string | null;
  byGlassPrice: number | null;
  bottlePrice: number | null;
  /** r109 menu-g3: every size the line prints, as printed; never carried to a house price. */
  printedSizes?: PrintedSize[] | null;
  /** r112 menu-g2: the options and add-ons the line prints, as kept; never a house price. */
  printedOptions?: PrintedOption[] | null;
  rawText: string | null;
  /** r110 menu-g4: the line's page in the kept file, or null when not known. */
  printedPage?: number | null;
  matched: boolean;
  needsReview: boolean;
  /** ADR 0193: what this line did to the house's own price. */
  priceSync?: MenuPriceSync;
  priceSyncError?: string | null;
  /** ADR 0193: set when a blank menu price kept the house's last known one, or found none. */
  priceFlag?: PriceFlag | null;
  priceFlagNote?: string | null;
  /** ADR 0193 round 3: the kinds a price lock held, with their locks. */
  priceHeld?: HeldKind[];
  /**
   * Set when two or more of the house's goods fit this line by name, kind,
   * vintage and size: none was guessed, and the line went to the library.
   */
  houseCandidates?: HouseCandidate[];
}

@Injectable()
export class MenusService {
  restoreArrivalThreshold(
    restaurantId: string,
    actorId: string,
    batchId: string,
    rowId: string,
  ) {
    return restoreArrivalEntry(
      this.dbService,
      "threshold",
      restaurantId,
      actorId,
      batchId,
      rowId,
    );
  }

  /** Guarded seven-day restore, with expected values loaded from the sealed receipt. */
  restoreArrival(
    restaurantId: string,
    actorId: string,
    batchId: string,
    rowId: string,
  ) {
    return restoreArrivalEntry(
      this.dbService,
      "menu_item",
      restaurantId,
      actorId,
      batchId,
      rowId,
    );
  }

  private readonly logger = new Logger(MenusService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly csvParser: CsvParserService,
    private readonly scanParser: ScanParserService,
    private readonly wineSubmissions: WineSubmissionsService,
    // DD-r108-18. Optional only so the specs that build the service by hand
    // keep compiling; MenusModule imports NotificationsModule, so Nest fills it.
    // Optional so specs that build the service by hand keep compiling;
    // MenusModule imports NotificationsModule, so Nest fills it.
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * Read a menu and KEEP it as its own version (ADR 0193, menu versions; the
   * founder, 2026-09-21: keep all menu extractions -- the source and the
   * extracted lines -- over time; after a photo and an extraction the person
   * chooses whether it becomes the current menu; either way the extraction is
   * kept as ML data).
   *
   * This used to reuse the house's one `active` menu and append the lines to
   * it, seeding inventory and prices as it went: a re-scan was
   * indistinguishable from the menu it replaced and its source was thrown
   * away. Now every read is a NEW `restaurant_menus` row in `draft`, carrying
   * the source file (or why it could not be kept), the parser's lines as read,
   * who read it and when, and the person's optional cadence tag and date. Its
   * lines are resolved against the library and stored, but they do not touch
   * the house's inventory or prices: that happens when an owner or manager
   * makes it current (`makeCurrent`).
   */
  async importMenu(
    dto: ImportMenuDto,
    userId: string,
    link: { url: string } | null = null,
  ): Promise<MenuImportReply> {
    const { restaurantId } = dto;
    // Checked before the billed read: a date that is not on the calendar
    // refuses the upload rather than failing after it was paid for.
    const menuDate = parseMenuDate(dto.menuDate);

    // A scan (billed, slow) reads in the background; a sheet or typed lines at once.
    if (dto.method === "scan") return this.beginScan(dto, userId, menuDate);

    // 1. Parse input → WineExtractItem[].
    let items: WineExtractItem[];
    const warnings: MenuReadWarning[] = [];
    let notes: CsvRowIssue[] = [];
    let sourceBytes: Buffer | null = null;
    let sourceMime: { mime: string; ext: string } | null = null;
    if (dto.method === "csv") {
      if (dto.data.fileBase64) {
        ({ items, issues: notes } = await this.csvParser.readExcel(
          dto.data.fileBase64,
        ));
        sourceBytes = Buffer.from(dto.data.fileBase64, "base64");
        sourceMime = sniffMime(sourceBytes);
      } else {
        // `data` is checked only as an object, so its fields arrive as sent.
        // The file's text must be text: an array or an object here would be
        // read as something else, and `Buffer.from` sizes a buffer by an
        // object's own `length`.
        const csv: unknown = dto.data.csvContent;
        if (typeof csv !== "string")
          throw new BadRequestException(
            "A spreadsheet is sent as its text (data.csvContent) or as the file (data.fileBase64). Nothing was read.",
          );
        ({ items, issues: notes } = this.csvParser.read(csv));
        sourceBytes = Buffer.from(csv, "utf8");
        sourceMime = { mime: "text/csv", ext: "csv" };
      }
    } else {
      items = dto.data.items ?? [];
    }

    // 1b. A read with no line is refused BEFORE anything is written: no source
    // upload, no draft version, no onboarding mark (QA B-5; ADR 0067, a failed
    // read is never an empty one).
    if (items.length === 0) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        error: "Unprocessable Entity",
        message: EMPTY_READ_REFUSAL[dto.method] ?? EMPTY_READ_REFUSAL.scan,
        warnings,
      });
    }

    // 1c. A sheet read from a link (r114 menu-g2) whose bytes are a draft or the
    // current menu already is that read reopened: no second draft. An upload of
    // the same file is still read again (2b), a choice the house may mean.
    if (link && sourceBytes) {
      const sha256 = crypto.createHash("sha256").update(sourceBytes).digest("hex");
      const earlier = await this.sameSheetRead(restaurantId, sha256);
      if (earlier) return earlier;
    }

    // 2. Keep the source, or say why it was not kept.
    const kept =
      sourceBytes && sourceMime
        ? await this.keepSource(restaurantId, sourceBytes, sourceMime)
        : null;

    // 2b. The same file as a menu already kept is said, not refused: a second
    // read of it is a choice the house may mean (a fresh photo read, a re-run).
    if (kept?.path) {
      const again = await this.earlierReadOfFile(restaurantId, kept.sha256);
      if (again) notes = [...notes, again];
    }

    // 3. A new version, in draft: kept whether or not it is ever made current.
    const menu = await this.createVersion(
      restaurantId,
      userId,
      dto,
      items,
      warnings,
      kept,
      menuDate,
      "done",
      link?.url ?? null,
    );

    // 4-6: resolve against the wine library, insert menu_items, and create the
    // governance submission trail. NOT current, so no inventory or price.
    // A failed resolve keeps the version, its extraction and its source: the
    // read was paid for and ADR 0193 keeps every extraction. The reason its lines
    // are missing is written on the version, and a menu with no line cannot be
    // made current (r102 menu-func-3), so the draft is harmless.
    let reviewItems: MenuImportReviewItem[];
    try {
      reviewItems = await this.resolveAndPersistItems(items, restaurantId, menu.id, userId, dto.method, false);
    } catch (err) {
      await this.noteMissingLines(restaurantId, menu.id, kept?.failure ?? null, err);
      throw err;
    }

    // menu_uploaded is NOT ticked here: a draft is not the house's menu and no
    // price moved. It ticks when a menu is made current (r102 menu-func-5).

    return {
      menuId: menu.id,
      current: false,
      itemsExtracted: items.length,
      submissionsCreated: reviewItems.filter((r) => r.submissionId).length,
      items: reviewItems,
      source: { kept: !!kept?.path, failure: kept?.failure ?? null },
      warnings,
      notes,
    };
  }

  /** The fenced fetch (menu-url-fetch.ts); a seam so a test never touches the network. */
  linkFetcher: (url: string) => Promise<FetchedMenuLink> = (url) => fetchMenuLink(url);

  /**
   * Read a menu from a web link (DD-r108-66). The caller has already checked
   * the role and takes the house from the session. The gateway fetches the
   * link through the SSRF fence (#2285); a refusal is a 422 in the fence's
   * words. A PDF or a photo is read exactly as an upload of it; a web page is
   * read as its visible text. Either way it is a scan read in the background
   * (`reading: true`), kept as its own draft version that remembers the link
   * it came from (`source_url`, as pasted).
   */
  async importMenuFromUrl(restaurantId: string, userId: string, url: string): Promise<MenuImportReply> {
    let fetched: FetchedMenuLink;
    try {
      fetched = await this.linkFetcher(url);
    } catch (err) {
      if (err instanceof MenuLinkRefused) throw new UnprocessableEntityException(err.message);
      throw err;
    }
    const dto = { method: "scan", restaurantId, data: {} } as ImportMenuDto;
    // The link is kept as pasted, never the address after redirects: a Dropbox ?dl=1 or a Drive
    // download redirects to a short-lived signed address that "Check again" could not read hours later.
    // The fence re-validates the pasted link (and every redirect hop) on each fetch.
    const keptUrl = url;
    // A sheet keeps the link as pasted: a published Google sheet redirects to a short-lived signed address
    // on googleusercontent.com, which "Check again" could not read a day later.
    if (fetched.kind === "sheet") return this.importSheetLink(restaurantId, userId, fetched, url);
    // A Google sheet that is not published answers a sign-in page or the editor, not the sheet.
    // A sheet published as a Web page (/pubhtml) answers its table as html and is read as page text.
    if (fetched.kind === "html" && [url, fetched.finalUrl].some(isGoogleSheetLink) && !isPublishedSheetPage(fetched.finalUrl)) {
      throw new UnprocessableEntityException(SHEET_NOT_PUBLISHED);
    }
    if (fetched.kind !== "html") {
      dto.data.imageBase64 = fetched.bytes.toString("base64");
      return this.beginScan(dto, userId, null, { url: keptUrl });
    }
    const text = htmlToMenuText(fetched.bytes.toString("utf8"));
    if (text.length < MIN_PAGE_TEXT) throw new UnprocessableEntityException(THIN_PAGE_REFUSAL);
    return this.beginScan(dto, userId, null, { url: keptUrl, text });
  }

  /**
   * Check a kept menu's page again (r114 menu-g1): fetch the link it remembers
   * (`source_url`) through the same fence and read it as any link read. The
   * same text as a draft or the current menu reopens that read (`sameFileRead`):
   * no draft is made and no read is billed. A changed page is a new draft. The
   * caller has checked the role; the house is the session's, so another house's
   * menu is a 404. A menu not read from a link is a 409.
   */
  async readLinkAgain(restaurantId: string, userId: string, menuId: string): Promise<MenuImportReply> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, source_url")
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) throw menusUnreadable(error);
    if (!data) throw new NotFoundException("No menu of this restaurant by that id.");
    const url = (data as { source_url?: unknown }).source_url;
    if (typeof url !== "string" || url.trim() === "") throw new ConflictException(NOT_FROM_A_LINK);
    return this.importMenuFromUrl(restaurantId, userId, url);
  }

  /**
   * A sheet read from a link (r114 menu-g2): the sheet reader reads it, no model
   * call. A CSV is decoded by its charset (UTF-8 when none is stated; the
   * decoder drops a BOM; windows-1254 and any label the platform knows are read); letters
   * that do not decode are a 422, never mojibake prices. An XLSX goes as the
   * file. Either way it is a csv read that remembers its link.
   */
  private async importSheetLink(restaurantId: string, userId: string, fetched: FetchedMenuLink, keptUrl: string): Promise<MenuImportReply> {
    const dto = { method: "csv", restaurantId, data: {} } as ImportMenuDto;
    if (fetched.contentType === XLSX_TYPE) {
      dto.data.fileBase64 = fetched.bytes.toString("base64");
    } else {
      let text: string;
      try {
        text = new TextDecoder(fetched.charset ?? "utf-8", { fatal: true }).decode(fetched.bytes);
      } catch {
        throw new UnprocessableEntityException(SHEET_LETTERS_UNREADABLE);
      }
      // A UTF-8 BOM is dropped by the decoder itself (ignoreBOM is false).
      dto.data.csvContent = text;
    }
    return this.importMenu(dto, userId, { url: keptUrl });
  }

  /** The newest draft or current menu read from these exact sheet bytes, reopened as it stands now; null when none. */
  private async sameSheetRead(restaurantId: string, sha256: string): Promise<MenuImportReply | null> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, status, read_state, extracted_at, lines_extracted, source_path, source_failure, made_current_at")
      .eq("restaurant_id", restaurantId)
      .eq("source_sha256", sha256)
      .eq("source_method", "csv")
      .in("status", ["draft", "active"]);
    if (error) {
      // Not knowing costs one more free sheet read, never a lost one.
      this.logger.warn(`Could not look for an earlier read of the same sheet: ${error.message}`);
      return null;
    }
    const rows = ((data ?? []) as Array<Record<string, any>>)
      .filter((r) => !isRemovedFailedRead(r) && (r.read_state ?? "done") === "done")
      .sort((a, b) => String(b.extracted_at ?? "").localeCompare(String(a.extracted_at ?? "")));
    for (const row of rows) {
      const reply: MenuImportReply = {
        menuId: row.id,
        current: row.status === "active",
        itemsExtracted: Number(row.lines_extracted ?? 0),
        submissionsCreated: 0,
        items: [],
        source: { kept: !!row.source_path, failure: row.source_failure ?? null },
        warnings: [],
      };
      const reopened = await this.reopenedReply({ ...row, read_reply: reply }, restaurantId);
      if (reopened) return reopened;
    }
    return null;
  }

  /** Background reads this process is running, by menu id (the sweep spares them). */
  private readonly reading = new Map<string, Promise<void>>();
  /** Re-reads of missed pages under way in this process (r114), by menu id. */
  private readonly rereads = new Map<string, Promise<void>>();

  /** Resolves when this process's read of `menuId` has ended (tests, shutdown). */
  async whenRead(menuId: string): Promise<void> {
    await this.reading.get(menuId);
  }

  /**
   * Start a scan read and answer at once (founder 2026-11-07: "Background
   * job"; audit M12: a read past the web's 30 s "failed" while the server went
   * on). The file and the draft are kept BEFORE the read, so a read that fails
   * or is cut off still names its file and says why (ADR 0213 #17).
   *
   * Several photos sent together are one menu and one version (founder
   * 2026-11-07, "One upload = one version"), joined into one PDF, one photo
   * per page. The same bytes sent again reopen the read they made unless the
   * person asks to read them again (`readAgain`): a resend is not billed
   * twice. Two requests with the same bytes sent together (a double tap, a
   * retry, two phones) make one read: the database keeps one `reading` row
   * per house, file and labels (uq_restaurant_menus_one_read_of_a_file_at_a_time),
   * and the request that loses the insert joins the read already under way.
   */
  private async beginScan(
    dto: ImportMenuDto,
    userId: string,
    menuDate: { date: string; precision: "day" | "month" } | null,
    link: LinkRead | null = null,
  ): Promise<MenuImportReply> {
    const { restaurantId } = dto;
    const text = link?.text;
    const pages =
      text != null
        ? [Buffer.from(text, "utf8").toString("base64")]
        : Array.isArray(dto.data?.images)
          ? dto.data.images
          : typeof dto.data?.imageBase64 === "string"
            ? [dto.data.imageBase64]
            : null;
    if (!pages) {
      throw new BadRequestException(
        "A scan sends the photo or PDF it reads (data.imageBase64, or data.images for several pages). Nothing was kept.",
      );
    }
    // A page's text is its own source; never joined as photos into a PDF.
    const file = text != null ? pages[0] : await pagesToOneFile(pages);
    const bytes = Buffer.from(file, "base64");
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");

    const labels: ReadLabels = { cadence: dto.cadence ?? null, menuDate };
    if (dto.readAgain !== true) {
      const earlier = await this.sameFileRead(restaurantId, sha256, labels);
      if (earlier) return earlier;
    }

    const kept = await this.keepSource(restaurantId, bytes, text != null ? PAGE_TEXT_SOURCE : sniffMime(bytes));
    const sourceUrl = link?.url ?? null;
    let menu: { id: string };
    try {
      menu = await this.createVersion(restaurantId, userId, dto, [], [], kept, menuDate, "reading", sourceUrl);
    } catch (err) {
      if (!(err instanceof SameFileReading)) throw err;
      // Another request with these bytes and labels began its read first:
      // this one joins it (readAgain too: reading the file twice at once
      // would only pay twice for one answer). The source path is the file's
      // own hash, so the upload above wrote the same object, not a second.
      const joined = await this.sameFileRead(restaurantId, sha256, labels, { readingOnly: true });
      if (joined) return joined;
      // The read in the way is one nobody is reading any more: end it, then begin.
      await this.sweepStaleReads(restaurantId);
      try {
        menu = await this.createVersion(restaurantId, userId, dto, [], [], kept, menuDate, "reading", sourceUrl);
      } catch (again) {
        if (!(again instanceof SameFileReading)) throw again;
        throw new ConflictException(
          "This file is already being read for this house. Wait for that read, then look on the Menu page. Nothing new was kept.",
        );
      }
    }
    // Detached; must never reject (an unhandled rejection ends the process).
    const run = this.finishScan(menu.id, restaurantId, file, dto, userId, kept, text)
      .catch((err) => this.logger.error(`Menu read ${menu.id} could not record how it ended: ${(err as Error)?.message ?? err}`))
      .finally(() => this.reading.delete(menu.id));
    this.reading.set(menu.id, run);

    return {
      menuId: menu.id,
      current: false,
      reading: true,
      pages: pages.length,
      itemsExtracted: 0,
      submissionsCreated: 0,
      items: [],
      source: { kept: !!kept?.path, failure: kept?.failure ?? null },
      warnings: [],
    };
  }

  /**
   * The read these exact bytes already made for this house, if it is still
   * worth reopening (founder 2026-11-07, "One upload = one version"; a resend
   * is not billed twice). Reopened, it is said as it is NOW, never as it was
   * frozen when the read finished (batch review of #1062):
   *
   * - only a read whose labels fit: a cadence or menu date the new upload
   *   names must be the version's own. The same file for another day is its
   *   own version, read again; an upload that names no label takes the
   *   version's.
   * - only a draft or the current menu. A retired menu sent again is read
   *   as a new version, so its choice is made afresh and never rolls the
   *   house back to an old menu under an "already read" banner.
   * - its lines are the live ones (`reopenedReply`): a discarded line is not
   *   offered again, a corrected name or price is the corrected one.
   *
   * `readingOnly` looks only for a read under way (the losing side of two
   * imports of the same file at once).
   */
  private async sameFileRead(
    restaurantId: string,
    sha256: string,
    labels: ReadLabels,
    opts: { readingOnly?: boolean } = {},
  ): Promise<MenuImportReply | null> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, status, read_state, read_reply, extracted_at, source_path, source_failure, cadence, menu_date, menu_date_precision")
      .eq("restaurant_id", restaurantId)
      .eq("source_sha256", sha256)
      .eq("source_method", "scan");
    if (error) {
      // Not knowing costs one more read, never a lost one.
      this.logger.warn(`Could not look for an earlier read of the same file: ${error.message}`);
      return null;
    }
    const fits = (row: Record<string, any>) =>
      (labels.cadence === null || (row.cadence ?? null) === labels.cadence) &&
      (labels.menuDate === null ||
        ((row.menu_date ?? null) === labels.menuDate.date && (row.menu_date_precision ?? null) === labels.menuDate.precision));
    const rows = ((data ?? []) as Array<Record<string, any>>)
      .filter(fits)
      .sort((a, b) => String(b.extracted_at ?? "").localeCompare(String(a.extracted_at ?? "")));
    const cutoff = Date.now() - READ_STALE_MS;
    for (const row of rows) {
      const state = (row.read_state as MenuReadState | undefined) ?? "done";
      if (state === "reading" && (this.reading.has(row.id) || Date.parse(row.extracted_at) >= cutoff)) {
        return {
          menuId: row.id,
          current: false,
          reading: true,
          itemsExtracted: 0,
          submissionsCreated: 0,
          items: [],
          source: { kept: !!row.source_path, failure: row.source_failure ?? null },
          warnings: [],
        };
      }
      if (opts.readingOnly) continue;
      if (
        state === "done" &&
        (row.status === "draft" || row.status === "active") &&
        row.read_reply &&
        typeof row.read_reply === "object"
      ) {
        const reopened = await this.reopenedReply(row, restaurantId);
        if (reopened) return reopened;
      }
    }
    return null;
  }

  /**
   * A finished read as it stands now: the reply it was kept with, its lines
   * replaced by the version's live ones. A line discarded since is gone; a
   * corrected field is the corrected value; a line added since is there. What
   * the read did when it ran (its price-sync outcome, its match) stays as the
   * read said it. A line read that fails gives null: the caller reads the
   * file again rather than show lines it could not check.
   */
  private async reopenedReply(row: Record<string, any>, restaurantId: string): Promise<MenuImportReply | null> {
    const reply = row.read_reply as MenuImportReply;
    const live: Array<Record<string, any>> = [];
    let after: string | null = null;
    for (;;) {
      let q = this.dbService.supabase
        .from("menu_items")
        .select(`${LINE_SELECT}, submission_id`)
        .eq("menu_id", row.id)
        .eq("restaurant_id", restaurantId)
        .neq("status", "discarded");
      if (after) q = q.gt("id", after);
      const { data, error } = await q.order("id", { ascending: true }).limit(PAGE_ROWS);
      if (error) {
        this.logger.warn(`Could not read the lines of earlier read ${row.id}; reading the file again: ${error.message}`);
        return null;
      }
      const page = (data ?? []) as Array<Record<string, any>>;
      live.push(...page);
      if (page.length < PAGE_ROWS) break;
      after = String(page[page.length - 1].id);
    }
    live.sort(byPrintedOrder);
    const asRead = new Map((Array.isArray(reply.items) ? reply.items : []).map((i) => [i.menuItemId, i]));
    const money = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
    const items: MenuImportReviewItem[] = live.map((line) => {
      const was = asRead.get(line.id);
      return {
        ...(was ?? {
          submissionId: line.submission_id ?? null,
          matched: !!line.wine_library_id,
          needsReview: false,
          rawText: line.raw_extracted_text ?? null,
        }),
        menuItemId: line.id,
        inventoryItemId: line.inventory_item_id ?? null,
        name: line.name,
        producer: line.producer ?? null,
        category: line.category ?? null,
        vintage: line.vintage ?? null,
        region: line.region ?? null,
        grapeVariety: line.grape_variety ?? null,
        nameAlt: typeof line.printed_name_alt === "string" ? line.printed_name_alt : null,
        byGlassPrice: money(line.by_glass_price),
        bottlePrice: money(line.bottle_price),
        printedSizes: keepPrintedSizes(line.printed_sizes, null).sizes,
        printedOptions: Array.isArray(line.printed_options) ? (line.printed_options as PrintedOption[]) : null,
        printedPage: line.printed_page ?? null,
        priceFlag: line.price_flag ?? null,
        priceFlagNote: line.price_flag_note ?? null,
      };
    });
    return {
      ...reply,
      items,
      current: row.status === "active",
      reopened: { readAt: row.extracted_at ?? null },
    };
  }

  /** The background half of a scan. Never rejects: every ending is written on the version. */
  private async finishScan(
    menuId: string,
    restaurantId: string,
    file: string,
    dto: ImportMenuDto,
    userId: string,
    kept: { path: string | null; failure: string | null } | null,
    pageText?: string,
  ): Promise<void> {
    const sb = this.dbService.supabase;
    // r113 menu-g6: pages done of a split read, stored as each chunk ends (menu-read-progress.ts).
    const progress = readProgressWriter(sb, menuId, restaurantId, this.logger);
    try {
      const { items, warnings } =
        pageText != null
          ? await this.scanParser.parseTextWithWarnings(pageText, restaurantId)
          : await this.scanParser.parseWithWarnings(file, restaurantId, progress.say);
      // The last page's write lands before the read's end is written, so it never trails the end.
      await progress.settled();
      if (items.length === 0) {
        const ended = await this.endRead(menuId, { read_state: "failed", read_failure: EMPTY_SCAN_FAILED, read_warnings: warnings });
        if (ended === "ended") await this.tellReadEnded(menuId, restaurantId, { state: "failed" });
        return;
      }
      const { error: linesError } = await sb
        .from("restaurant_menus")
        .update({ extraction: items, read_warnings: warnings, lines_extracted: items.length })
        .eq("id", menuId)
        .eq("restaurant_id", restaurantId);
      if (linesError) throw new Error(`the lines read could not be kept: ${linesError.message}`);
      const reviewItems = await this.resolveAndPersistItems(items, restaurantId, menuId, userId, dto.method, false);
      const reply: MenuImportReply = {
        menuId,
        current: false,
        itemsExtracted: items.length,
        submissionsCreated: reviewItems.filter((r) => r.submissionId).length,
        items: reviewItems,
        source: { kept: !!kept?.path, failure: kept?.failure ?? null },
        warnings,
      };
      const ended = await this.endRead(menuId, { read_state: "done", read_reply: reply });
      // The sweep already said this read stopped (it ran past half an hour, or
      // another server took it for dead): it stays failed, so it keeps no line.
      if (ended === "not_reading") await this.dropUnfinishedRead(menuId, restaurantId);
      if (ended === "ended") await this.tellReadEnded(menuId, restaurantId, { state: "done", lines: items.length });
    } catch (err) {
      this.logger.error(`Menu read ${menuId} failed: ${(err as Error)?.message ?? err}`);
      // A failed read keeps no half of what it wrote: its lines and the library
      // submissions made for them go (dropUnfinishedRead); the version says why.
      await this.dropUnfinishedRead(menuId, restaurantId);
      const ended = await this.endRead(menuId, {
        read_state: "failed",
        read_failure: failureWords(err),
        lines_extracted: 0,
        extraction: [],
      });
      if (ended === "ended") await this.tellReadEnded(menuId, restaurantId, { state: "failed" });
    }
  }

  /**
   * One bell row for each owner and manager of the house when a read ends
   * (DD-r108-18). Only the call that WON the `read_state = 'reading'` update
   * calls this, so two endings of one read (a slow read and the sweep, or two
   * servers) write one row, not two, and no unique key is needed. Never
   * rejects: a bell that cannot be written must not turn a finished read into
   * a failed one (the caller's catch would drop its lines).
   */
  private async tellReadEnded(
    menuId: string,
    restaurantId: string,
    outcome: { state: "done"; lines: number } | { state: "failed" },
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      // Who is an owner or manager here right now: the one reader of that
      // (SEC-2026-09-28), so a membership past its valid_until, or not yet
      // started, is not told either.
      let people: string[];
      try {
        people = await houseMembersInRoles(this.dbService.supabase, restaurantId, READ_ENDED_AUDIENCE);
      } catch (err) {
        // An unreadable roster tells nobody, never the whole house.
        this.logger.error(`Menu read ${menuId} ended, but who to tell could not be read: ${(err as Error)?.message ?? err}`);
        return;
      }
      const note = readEndedNote(outcome);
      for (const userId of people) {
        try {
          await this.notifications.createNotification({
            userId,
            restaurantId,
            type: "menu_read",
            title: note.title,
            message: note.message,
            priority: "medium",
            actionUrl: "/menu",
            actionLabel: "Open the Menu page",
            metadata: { menuId, readState: outcome.state },
          });
        } catch (err) {
          this.logger.error(`Menu read ${menuId} ended, but ${userId} could not be told: ${(err as Error)?.message ?? err}`);
        }
      }
    } catch (err) {
      this.logger.error(`Menu read ${menuId} ended, but nobody could be told: ${(err as Error)?.message ?? err}`);
    }
  }

  /**
   * Ends a read that is still `reading`. A read the sweep has already ended
   * is left as the sweep said (`not_reading`), never turned back into done.
   */
  private async endRead(
    menuId: string,
    patch: Record<string, unknown>,
  ): Promise<"ended" | "not_reading" | "unknown"> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .update(patch)
      .eq("id", menuId)
      .eq("read_state", "reading")
      .select("id");
    if (error) {
      this.logger.error(`Menu read ${menuId} ended but could not say so: ${error.message}`);
      return "unknown";
    }
    return Array.isArray(data) && data.length > 0 ? "ended" : "not_reading";
  }

  /**
   * What a read that did not finish wrote for its version goes: its lines, and
   * the library submissions made for them. A submission names no menu, so it
   * is found through the line that points at it, before the lines go. Library
   * rows the resolver added stay: they are the shared library's, matched by
   * signature and reused by the next read of the same wine (the synchronous
   * path left them too; PR #773's register entry). A submission whose line was
   * never pointed at it (the process died between the two writes) is not
   * found here either; the transaction that would close both is still owed.
   */
  private async dropUnfinishedRead(menuId: string, restaurantId: string): Promise<void> {
    const sb = this.dbService.supabase;
    const { data: lines, error: readError } = await sb
      .from("menu_items")
      .select("id, submission_id")
      .eq("menu_id", menuId)
      .eq("restaurant_id", restaurantId);
    if (readError) this.logger.error(`Lines of unfinished read ${menuId} could not be read: ${readError.message}`);
    const submissionIds = ((lines ?? []) as Array<{ submission_id?: string | null }>)
      .map((l) => l.submission_id)
      .filter((id): id is string => typeof id === "string" && id !== "");
    const { error: dropError } = await sb.from("menu_items").delete().eq("menu_id", menuId).eq("restaurant_id", restaurantId);
    if (dropError) {
      // The lines still point at their submissions; removing those now would
      // only null the pointers (ON DELETE SET NULL) and hide what is left.
      this.logger.error(`Lines of unfinished read ${menuId} were not removed: ${dropError.message}`);
      return;
    }
    if (submissionIds.length === 0) return;
    const { error: subError } = await sb
      .from("master_wine_library_submissions")
      .delete()
      .eq("restaurant_id", restaurantId)
      .in("id", submissionIds);
    if (subError) this.logger.error(`Submissions of unfinished read ${menuId} were not removed: ${subError.message}`);
  }

  /** A read nobody is reading any more (a restart) is said to have failed, lazily, when someone looks. */
  private async sweepStaleReads(restaurantId: string): Promise<void> {
    const sb = this.dbService.supabase;
    const { data, error } = await sb
      .from("restaurant_menus")
      .select("id, extracted_at")
      .eq("restaurant_id", restaurantId)
      .eq("read_state", "reading");
    if (error) return void this.logger.warn(`Could not look for stopped menu reads: ${error.message}`);
    const cutoff = Date.now() - READ_STALE_MS;
    const stale = ((data ?? []) as Array<{ id: string; extracted_at: string | null }>)
      .filter((r) => !this.reading.has(r.id) && !(Date.parse(String(r.extracted_at)) >= cutoff))
      .map((r) => r.id);
    if (stale.length === 0) return;
    const { data: ended, error: upd } = await sb
      .from("restaurant_menus")
      .update({ read_state: "failed", read_failure: STOPPED_READ_FAILED, lines_extracted: 0, extraction: [] })
      .eq("restaurant_id", restaurantId)
      .eq("read_state", "reading")
      .in("id", stale)
      .select("id");
    if (upd) return void this.logger.warn(`Could not end stopped menu reads: ${upd.message}`);
    // A stopped read keeps no half of what it wrote, as a failed one does.
    // This sweep won those rows' transition, so it is the one that tells the house.
    for (const row of (ended ?? []) as Array<{ id: string }>) {
      await this.dropUnfinishedRead(row.id, restaurantId);
      await this.tellReadEnded(row.id, restaurantId, { state: "failed" });
    }
  }

  /**
   * Reads a draft's missed pages again, into the same draft (r114 menu,
   * DD-r113-26). Only the page ranges its missed-page warnings name are sent,
   * from the kept file. The draft's `read_state` is never touched (a version
   * in 'reading' is swept, and a failed read drops EVERY line of it): the
   * re-read holds `reread_started_at` instead, won by a conditional update.
   * Runs in the background; GET .../read-pages says where it stands.
   */
  async rereadMissedPages(restaurantId: string, userId: string, menuId: string): Promise<RereadStatus> {
    const sb = this.dbService.supabase;
    const { data: row, error } = await sb
      .from("restaurant_menus")
      .select("id, status, read_state, read_warnings, source_path")
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) throw new InternalServerErrorException(`This menu could not be read just now, so no page was read again (${error.message}).`);
    if (!row) throw new NotFoundException("Menu not found");
    if (row.status !== "draft") {
      throw new ConflictException(
        row.status === "active"
          ? "This is the current menu. Missed pages are read again on a draft: copy it into a new draft first. Nothing was read."
          : "This menu is put away. Bring it back as a draft to read its missed pages again. Nothing was read.",
      );
    }
    const state = (row.read_state as string | null) ?? "done";
    if (state !== "done") {
      throw new ConflictException(
        state === "reading"
          ? "This menu is still being read. Wait for the read to finish, then read its missed pages again. Nothing was read."
          : "This menu's read failed, so it has no pages to read again. Read the file again instead. Nothing was read.",
      );
    }
    const { ranges, unranged } = rereadRanges(row.read_warnings);
    if (ranges.length === 0) {
      throw new ConflictException(
        unranged > 0
          ? "The read missed part of this menu but did not say which pages, so they cannot be read again by page. Read the whole file again instead. Nothing was read."
          : "This menu has no missed pages to read again.",
      );
    }
    if (pagesIn(ranges) > REREAD_MAX_PAGES) {
      throw new ConflictException(`The missed pages come to more than ${REREAD_MAX_PAGES}, more than one read sends. Divide the file and read it again. Nothing was read.`);
    }
    if (!row.source_path) throw new ConflictException("This menu's file was not kept, so its pages cannot be read again. Nothing was read.");
    const busy = "The missed pages of this menu are being read again already. Wait for that read. Nothing new was started.";
    if (this.rereads.has(menuId)) throw new ConflictException(busy);

    // The one call that sets reread_started_at runs the re-read; a start older
    // than half an hour is a gateway that died mid-read, so it may be taken.
    const startedAt = new Date().toISOString();
    const stale = new Date(Date.now() - REREAD_STALE_MS).toISOString();
    let lock = sb
      .from("restaurant_menus")
      .update({ reread_started_at: startedAt })
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .eq("status", "draft");
    if (row.read_state != null) lock = lock.eq("read_state", "done");
    const { data: won, error: lockError } = await lock.or(`reread_started_at.is.null,reread_started_at.lt.${stale}`).select("id");
    if (lockError) {
      if (lockError.code === "42703") throw new ConflictException("Reading missed pages again is not ready on this server yet. Nothing was read.");
      throw new InternalServerErrorException(`The re-read could not begin just now (${lockError.message}). Nothing was read.`);
    }
    if (!Array.isArray(won) || won.length === 0) throw new ConflictException(busy);

    // Detached; must never reject (an unhandled rejection ends the process).
    const run = this.runReread(restaurantId, userId, menuId, { warnings: row.read_warnings, path: row.source_path as string }, ranges, startedAt)
      .catch((err) => this.logger.error(`Re-read of menu ${menuId} could not record how it ended: ${(err as Error)?.message ?? err}`))
      .finally(() => this.rereads.delete(menuId));
    this.rereads.set(menuId, run);
    return { menuId, state: "reading", missed: ranges, unranged, outcome: null };
  }

  /** Where the re-read of a draft's missed pages stands (`GET /menu-versions/:menuId/read-pages`). */
  async rereadStatus(restaurantId: string, menuId: string): Promise<RereadStatus> {
    const { data: row, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, read_warnings, reread_started_at, reread_outcome")
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) throw new InternalServerErrorException(`Where this menu's re-read stands could not be read just now (${error.message}).`);
    if (!row) throw new NotFoundException("Menu not found");
    const { ranges, unranged } = rereadRanges(row.read_warnings);
    const o = row.reread_outcome && typeof row.reread_outcome === "object" ? (row.reread_outcome as Record<string, unknown>) : null;
    const outcome = o
      ? {
          at: typeof o.at === "string" ? o.at : null,
          pages: Array.isArray(o.pages) ? (o.pages as PageRange[]) : [],
          added: typeof o.added === "number" ? o.added : 0,
          same: typeof o.same === "number" ? o.same : 0,
          failure: typeof o.failure === "string" ? o.failure : null,
        }
      : null;
    const started = typeof row.reread_started_at === "string" ? Date.parse(row.reread_started_at) : NaN;
    if (Number.isFinite(started)) {
      if (started >= Date.now() - REREAD_STALE_MS) return { menuId, state: "reading", missed: ranges, unranged, outcome };
      // Nobody has heard from it for half an hour: it stopped. Its lines, if any, are kept.
      return {
        menuId,
        state: "failed",
        missed: ranges,
        unranged,
        outcome: { at: null, pages: ranges, added: 0, same: 0, failure: "The re-read stopped without finishing. Read the missed pages again." },
      };
    }
    return { menuId, state: o?.state === "done" || o?.state === "failed" ? o.state : "none", missed: ranges, unranged, outcome };
  }

  /** 409 while a re-read of this draft's missed pages is running (one nobody has heard from for REREAD_STALE_MS is not). */
  private async assertNotBeingReread(restaurantId: string, menuId: string): Promise<void> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("reread_started_at")
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) throw menusUnreadable(error);
    const started = typeof data?.reread_started_at === "string" ? Date.parse(data.reread_started_at) : NaN;
    if (Number.isFinite(started) && started >= Date.now() - REREAD_STALE_MS) {
      throw new ConflictException("Its missed pages are being read again. Choose it as the current menu once that is done; nothing was changed.");
    }
  }

  /** The background half of a re-read. Never rejects; removes only the lines IT added, and only on failure. */
  private async runReread(
    restaurantId: string,
    userId: string,
    menuId: string,
    row: { warnings: unknown; path: string },
    ranges: PageRange[],
    startedAt: string,
  ): Promise<void> {
    const sb = this.dbService.supabase;
    const added: string[] = [];
    const notDraft = "the menu stopped being a draft while its pages were read, so the lines read were not kept";
    const stillDraft = async () => {
      const { data, error } = await sb.from("restaurant_menus").select("status").eq("id", menuId).eq("restaurant_id", restaurantId).maybeSingle();
      if (error) {
        this.logger.error(`Re-read of menu ${menuId}: draft status could not be read: ${error.message}`);
        throw new RereadSaid("whether the menu is still a draft could not be read just now");
      }
      if (data?.status !== "draft") throw new RereadSaid(notDraft);
    };
    let outcome: Record<string, unknown>;
    // Only a read that finished states new warnings; a failed one leaves them as they were.
    let readWarnings: unknown = undefined;
    try {
      const { data: file, error: fileError } = await sb.storage.from(SOURCE_BUCKET).download(row.path);
      if (fileError || !file) {
        this.logger.error(`Re-read of menu ${menuId}: kept file could not be fetched: ${fileError?.message ?? "nothing came back"}`);
        throw new RereadSaid("the kept file could not be fetched just now");
      }
      const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");

      const read: PageRange[] = [];
      const items: WineExtractItem[] = [];
      const fresh: MenuReadWarning[] = [];
      let lastError: unknown = null;
      for (const range of ranges) {
        try {
          const got = await this.scanParser.parsePagesWithWarnings(base64, range, restaurantId);
          if (!got) throw new Error(`pages ${range.first}-${range.last} are not in the kept file`);
          const moved = onWholeFile(got.items, got.warnings, range);
          items.push(...moved.items);
          fresh.push(...moved.warnings);
          read.push(range);
        } catch (err) {
          // A spend limit or a busy reader stops the whole re-read; one range's
          // own failure keeps that range's warning and goes on to the next.
          if ((err instanceof HttpException && err.getStatus() === 429) || err instanceof MenuReadWaitingException) throw err;
          lastError = err;
          this.logger.error(`Re-read of menu ${menuId} pages ${range.first}-${range.last} failed: ${(err as Error)?.message ?? err}`);
        }
      }
      if (read.length === 0) throw lastError ?? new Error("no page range could be read");

      const kept: Array<Record<string, unknown>> = [];
      for (let from = 0; ; from += 1000) {
        // Every line, discarded ones too (a line left out stays out), past the 1000-row cap.
        const { data, error } = await sb
          .from("menu_items")
          .select("id, name, producer, vintage, bottle_price, by_glass_price, printed_page")
          .eq("menu_id", menuId)
          .eq("restaurant_id", restaurantId)
          .order("id")
          .range(from, from + 999);
        if (error) {
          this.logger.error(`Re-read of menu ${menuId}: the draft's lines could not be read: ${error.message}`);
          throw new RereadSaid("the draft's lines could not be read just now");
        }
        kept.push(...((data ?? []) as Array<Record<string, unknown>>));
        if (!data || data.length < 1000) break;
      }
      // The first read, unedited: a truncated range kept lines from before the cut, and this read returns them again.
      const { data: first, error: firstError } = await sb.from("restaurant_menus").select("extraction").eq("id", menuId).eq("restaurant_id", restaurantId).maybeSingle();
      if (firstError) throw new Error(`the first read's lines could not be read (${firstError.message})`);
      const earlier = Array.isArray(first?.extraction) ? (first.extraction as Array<Record<string, unknown>>) : [];
      const { add, same } = newLinesOnly(items, kept, { lines: earlier, ranges: read });
      if (add.length > 0) {
        await stillDraft();
        const review = await this.resolveAndPersistItems(add, restaurantId, menuId, userId, "scan", false, await this.nextLineNo(menuId, restaurantId));
        added.push(...review.map((r) => r.menuItemId).filter((id): id is string => typeof id === "string"));
        // Made current or put away while the lines went in: they were never planned, so they go.
        await stillDraft();
      }
      readWarnings = warningsAfter(row.warnings, read, fresh);
      outcome = {
        state: "done",
        at: new Date().toISOString(),
        pages: read,
        added: added.length,
        same,
        failure: read.length < ranges.length ? (lastError instanceof HttpException ? `Some pages could not be read again: ${failureWords(lastError)}.` : "Some pages could not be read again just now.") : null,
      };
    } catch (err) {
      await this.dropRereadLines(menuId, restaurantId, added);
      // Only a refusal's own words or a sentence written here reaches the reply; any other error stays in the log.
      if (!(err instanceof HttpException) && !(err instanceof RereadSaid)) this.logger.error(`Re-read of menu ${menuId} failed: ${(err as Error)?.message ?? err}`);
      const said = err instanceof HttpException ? failureWords(err) : err instanceof RereadSaid ? err.message : "something went wrong just now";
      outcome = { state: "failed", at: new Date().toISOString(), pages: ranges, added: 0, same: 0, failure: `The missed pages were not read again: ${said}. The draft's lines are as they were.` };
    }
    // Only while this call still holds the re-read (a takeover after half an hour writes its own end).
    // Two literal writes rather than a spread, so the capture-contract guard can read every column.
    const ended =
      readWarnings === undefined
        ? sb.from("restaurant_menus").update({ reread_started_at: null, reread_outcome: outcome })
        : sb.from("restaurant_menus").update({ read_warnings: readWarnings, reread_started_at: null, reread_outcome: outcome });
    const { error } = await ended.eq("id", menuId).eq("restaurant_id", restaurantId).eq("reread_started_at", startedAt);
    if (error) this.logger.error(`Re-read of menu ${menuId} ended but could not say so: ${error.message}`);
  }

  /** The lines one re-read added, and their library submissions; never any other line. */
  private async dropRereadLines(menuId: string, restaurantId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const sb = this.dbService.supabase;
    const { data: lines, error: readError } = await sb.from("menu_items").select("id, submission_id").eq("menu_id", menuId).eq("restaurant_id", restaurantId).in("id", ids);
    // Without the lines' submission ids the library rows cannot be found; the lines still go, and the log says what was left.
    if (readError) this.logger.error(`Lines a failed re-read of ${menuId} added could not be read for their submissions: ${readError.message}`);
    const subs = ((lines ?? []) as Array<{ submission_id?: string | null }>).map((l) => l.submission_id).filter((s): s is string => typeof s === "string" && s !== "");
    const { error } = await sb.from("menu_items").delete().eq("menu_id", menuId).eq("restaurant_id", restaurantId).in("id", ids);
    if (error) return void this.logger.error(`Lines a failed re-read of ${menuId} added were not removed: ${error.message}`);
    if (subs.length === 0) return;
    const { error: subError } = await sb.from("master_wine_library_submissions").delete().eq("restaurant_id", restaurantId).in("id", subs);
    if (subError) this.logger.error(`Submissions a failed re-read of ${menuId} made were not removed: ${subError.message}`);
  }

  /** Where one read stands, and what it found once it is done (`GET /menu-versions/:id/read`). */
  async readStatus(
    restaurantId: string,
    menuId: string,
  ): Promise<{
    menuId: string;
    state: MenuReadState;
    failure: string | null;
    warnings: MenuReadWarning[];
    reply: MenuImportReply | null;
    /** r113 menu-g6: pages done of a split read while it goes on; null when the count is not known or the read ended. */
    progress: { pagesDone: number; pagesTotal: number } | null;
  }> {
    await this.sweepStaleReads(restaurantId);
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, read_state, read_failure, read_warnings, read_reply, read_progress")
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) throw new InternalServerErrorException(`The menu read could not be looked up: ${error.message}`);
    if (!data) throw new NotFoundException("No menu of this restaurant by that id.");
    const row = data as Record<string, any>;
    return {
      menuId,
      state: (row.read_state as MenuReadState | undefined) ?? "done",
      failure: row.read_failure ?? null,
      warnings: Array.isArray(row.read_warnings) ? row.read_warnings.filter((w: unknown) => w && typeof w === "object") : [],
      reply: row.read_reply && typeof row.read_reply === "object" ? (row.read_reply as MenuImportReply) : null,
      progress: row.read_state === "reading" ? readProgressOf(row.read_progress) : null,
    };
  }

  /** Arrival reads evidence without creating menu, library or inventory rows. */
  async previewArrivalMenu(
    method: "scan" | "csv",
    content: string,
    restaurantId: string,
    binary = false,
  ): Promise<WineExtractItem[]> {
    const items =
      method === "scan"
        ? await this.scanParser.parse(content, restaurantId, true)
        : binary
          ? await this.csvParser.parseExcel(content)
          : this.csvParser.parse(content);
    if (!items.length)
      throw new BadRequestException(
        "No supported beverage items were extracted. Nothing was imported.",
      );
    if (items.length > 500)
      throw new BadRequestException(
        "This menu contains more than 500 entries. Divide the evidence into smaller files.",
      );
    return items.map(({ raw_text: _raw, ...item }) => item);
  }

  /** A kept version after Arrival's held seal — not made current (ADR 0193). */
  async importParsedItems(
    items: WineExtractItem[],
    restaurantId: string,
    userId: string,
    method: "scan" | "csv" | "manual",
  ) {
    const dto = { restaurantId, method, data: { items } } as ImportMenuDto;
    const menu = await this.createVersion(
      restaurantId,
      userId,
      dto,
      items,
      [], // arrival refuses a partial read
      null,
      null,
    );
    const reviewItems = await this.resolveAndPersistItems(
      items,
      restaurantId,
      menu.id,
      userId,
      method,
      false,
    );
    return {
      menuId: menu.id,
      current: false,
      itemsExtracted: items.length,
      submissionsCreated: reviewItems.filter((r) => r.submissionId).length,
      items: reviewItems,
    };
  }

  /**
   * The source file, content-addressed under the house in the private bucket
   * the gateway already keeps original bytes in. A failed write is returned as
   * a reason (stored on the version), never swallowed into a menu that looks
   * kept -- the same rule document intake follows for its originals.
   */
  private async keepSource(
    restaurantId: string,
    bytes: Buffer,
    type: { mime: string; ext: string },
  ): Promise<{ path: string | null; sha256: string; mime: string; bytes: number; failure: string | null }> {
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    const path = `${restaurantId}/menus/${sha256}.${type.ext}`;
    try {
      const { error } = await this.dbService.supabase.storage
        .from(SOURCE_BUCKET)
        .upload(path, bytes, { contentType: type.mime, upsert: true });
      if (error) {
        this.logger.error(`Menu source ${path} was not kept: ${error.message}`);
        return { path: null, sha256, mime: type.mime, bytes: bytes.length, failure: SOURCE_NOT_TAKEN };
      }
      return { path, sha256, mime: type.mime, bytes: bytes.length, failure: null };
    } catch (err: any) {
      this.logger.error(`Menu source ${path} was not kept: ${err?.message ?? "unknown error"}`);
      return {
        path: null,
        sha256,
        mime: type.mime,
        bytes: bytes.length,
        failure: SOURCE_NOT_TAKEN,
      };
    }
  }

  /** Says on a kept version why its lines are missing; a failure to write it is logged, never hidden. */
  private async noteMissingLines(restaurantId: string, menuId: string, earlier: string | null, cause: unknown): Promise<void> {
    const why = `the lines could not be matched to wines: ${(cause as Error)?.message ?? "unknown error"}`;
    const { error } = await this.dbService.supabase
      .from("restaurant_menus")
      .update({ source_failure: earlier ? `${earlier}; ${why}` : why })
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId);
    if (error) this.logger.error(`menu ${menuId}: why its lines are missing could not be written: ${error.message}`);
  }

  /** A note when a menu the house keeps was read from these same bytes; one too when that could not be looked up. */
  private async earlierReadOfFile(restaurantId: string, sha256: string): Promise<CsvRowIssue | null> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, status")
      .eq("restaurant_id", restaurantId)
      .eq("source_sha256", sha256)
      .limit(20);
    if (error) return { row: 0, reason: "same_file_unchecked", raw: error.message };
    const rows = (data ?? []) as Array<{ id: string; status: string }>;
    if (rows.length === 0) return null;
    // The current menu is the one worth naming when it is among them.
    const status = rows.some((r) => r.status === "active") ? "active" : rows[0].status;
    return { row: 0, reason: "same_file", raw: status };
  }

  private async createVersion(
    restaurantId: string,
    userId: string,
    dto: ImportMenuDto,
    items: WineExtractItem[],
    warnings: MenuReadWarning[],
    kept: { path: string | null; sha256: string; mime: string; bytes: number; failure: string | null } | null,
    menuDate: { date: string; precision: "day" | "month" } | null,
    readState: MenuReadState = "done",
    sourceUrl: string | null = null,
  ): Promise<{ id: string }> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .insert({
        read_state: readState,
        restaurant_id: restaurantId,
        name: sourceUrl ? `Menu from ${new URL(sourceUrl).hostname}` : versionName(dto.method, menuDate),
        // Only a link read names the column, so a database a step behind the
        // migration still takes every other read.
        ...(sourceUrl ? { source_url: sourceUrl } : {}),
        menu_type: "beverage",
        status: "draft",
        cadence: dto.cadence ?? null,
        menu_date: menuDate?.date ?? null,
        menu_date_precision: menuDate?.precision ?? null,
        source_method: dto.method,
        source_path: kept?.path ?? null,
        source_sha256: kept?.path ? kept.sha256 : null,
        source_mime: kept?.mime ?? null,
        source_bytes: kept?.bytes ?? null,
        source_failure: kept?.failure ?? null,
        extraction: items,
        read_warnings: warnings,
        lines_extracted: items.length,
        extracted_by: userId,
        extracted_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (error && (error as { code?: string }).code === "23505" && readState === "reading") {
      // uq_restaurant_menus_one_read_of_a_file_at_a_time: the same file is already being read.
      throw new SameFileReading();
    }
    if (error || !data) {
      throw new InternalServerErrorException(
        `The menu was read but could not be kept, so nothing was saved: ${error?.message ?? "no row returned"}`,
      );
    }
    return data as { id: string };
  }

  /**
   * Adds one manager-entered wine to an existing menu during the review step.
   *
   * TENANT CHECK, added 2026-09-17 alongside `/menu`'s add/discard build
   * (ADR 0160 sec110 item 7). Before this, the lookup ran on `dto.menuId`
   * alone — a caller authenticated for ANY restaurant could add a line to a
   * DIFFERENT restaurant's menu by supplying its (non-secret, guessable by
   * enumeration) menu id, because nothing compared `menu.restaurant_id`
   * against the caller's own. `callerRestaurantId` is optional only so a
   * legacy call site missing it is refused loudly (`ForbiddenException`)
   * rather than silently — never so the check can be skipped.
   *
   * 2026-09-25 (PR #446, merged over #434): the house is now part of the
   * lookup itself, and another house's menu id is the SAME 404 as a missing
   * one (ADR 0147: a row that is not the caller's is a 404). #434 answered it
   * 403 "does not belong to the caller's restaurant", which told any
   * signed-in caller that the id is a real menu. A failed read is an error
   * (500), no longer folded into "not found". A session naming no house stays
   * a 403, the refusal ADR 0193 item 6 gives the sibling PATCH route.
   */
  async addMenuItem(
    dto: AddMenuItemDto,
    userId: string,
    callerRestaurantId?: string | null,
    // Whether the caller may set a house price (owner or manager, resolved by
    // the controller). Matters only when the menu is the CURRENT one and the
    // line names a price: that line then sets the house's own price, which
    // is an owner's or a manager's act (founder, 2026-09-21, answer 1).
    callerMayPrice = false,
  ): Promise<MenuImportReviewItem> {
    if (!callerRestaurantId) {
      throw new ForbiddenException(
        "This session is not attached to a restaurant, so no line can be added to a menu.",
      );
    }
    const { data: menu, error: menuErr } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, restaurant_id, status")
      .eq("id", dto.menuId)
      .eq("restaurant_id", callerRestaurantId)
      .maybeSingle();

    if (menuErr) {
      throw new Error(`Could not read the menu ${dto.menuId}: ${menuErr.message}`);
    }
    if (!menu || menu.restaurant_id !== callerRestaurantId) {
      throw new NotFoundException("Menu not found");
    }

    const isCurrent = menu.status === "active";
    const namesPrice =
      (dto.by_glass_price !== undefined && dto.by_glass_price !== null) ||
      (dto.bottle_price !== undefined && dto.bottle_price !== null);
    if (isCurrent && namesPrice && !callerMayPrice) {
      throw new ForbiddenException(
        "Only managers and owners can put a price on the current menu: it sets the house's own price. Nothing was added.",
      );
    }

    const item: WineExtractItem = {
      name: dto.name,
      producer: dto.producer,
      category: dto.category,
      vintage: dto.vintage,
      region: dto.region,
      grape_variety: dto.grape_variety,
      by_glass_price: dto.by_glass_price,
      bottle_price: dto.bottle_price,
    };

    const [reviewItem] = await this.resolveAndPersistItems(
      [item],
      menu.restaurant_id,
      menu.id,
      userId,
      "manual",
      isCurrent,
      await this.nextLineNo(menu.id, callerRestaurantId),
    );

    // Manager-added rows are always flagged for review, regardless of match.
    await this.dbService.supabase
      .from("menu_items")
      .update({
        status: "flagged",
        review_notes: "Manually added during review",
      })
      .eq("id", reviewItem.menuItemId)
      .eq("restaurant_id", callerRestaurantId);

    if (reviewItem.submissionId) {
      await this.dbService.supabase.from("override_events").insert({
        submission_id: reviewItem.submissionId,
        actor_id: userId,
        field_name: "name",
        old_value: null,
        new_value: dto.name,
        reason: "Manually added during import review",
        promotion_status: "pending",
      });
    }

    return { ...reviewItem, needsReview: true };
  }

  /**
   * r108 menu-g14: where a typed line goes on its menu -- after the last
   * numbered line, discarded ones included, so a place is never handed out
   * twice in turn. A menu whose lines are all unnumbered (read before
   * line_no) keeps them so: the typed line is unnumbered too, and the menu
   * stays in the one order it has. An empty menu starts at 0. A failed read
   * is an error, never a guessed place.
   */
  private async nextLineNo(menuId: string, restaurantId: string): Promise<number | null> {
    const sb = this.dbService.supabase;
    const { data, error } = await sb
      .from("menu_items")
      .select("line_no")
      .eq("menu_id", menuId)
      .eq("restaurant_id", restaurantId)
      .not("line_no", "is", null)
      .order("line_no", { ascending: false })
      .limit(1);
    if (error) {
      throw new InternalServerErrorException(`The menu's last line could not be read, so nothing was added (${error.message}).`);
    }
    const numbered = ((data ?? []) as Array<{ line_no?: number | null }>)
      .map((r) => r.line_no)
      .filter((n): n is number => n !== null && n !== undefined)
      .map(Number);
    if (numbered.length > 0) return Math.max(...numbered) + 1;
    const any = await sb.from("menu_items").select("id").eq("menu_id", menuId).eq("restaurant_id", restaurantId).limit(1);
    if (any.error) {
      throw new InternalServerErrorException(`The menu's lines could not be read, so nothing was added (${any.error.message}).`);
    }
    return (any.data ?? []).length > 0 ? null : 0;
  }

  /**
   * r112 menu-g3: per house, what the till feeds said, for 10 minutes. Only the
   * check and item-link reads are kept: the menu is read fresh on every call, so
   * a price saved a moment ago is compared as it now is (r112 review).
   */
  private readonly tillCache = new Map<string, { at: number; value: TillReads }>();

  /** r112 menu-g3: the till's price beside the current menu's (till-price-check.ts). Read-only; owner or manager. */
  async tillPrices(
    restaurantId: string,
    now: Date = new Date(),
  ): Promise<TillPrices & { menuId: string | null; timezone: string | null; timezoneReason: string | null }> {
    const menu = await this.getMenu(restaurantId, { rawLine: false });
    const { data, error } = await this.dbService.supabase.from("restaurants").select("currency, timezone").eq("id", restaurantId).maybeSingle();
    if (error) throw new InternalServerErrorException(`The house's money could not be read just now. Try again (${error.message}).`);
    const read = async (sb: Parameters<typeof readTill>[0], house: string, at: Date): Promise<TillReads> => {
      const hit = this.tillCache.get(house);
      if (hit && at.getTime() - hit.at < TILL_CACHE_MS) return hit.value;
      const value = await readTill(sb, house, at);
      this.tillCache.set(house, { at: at.getTime(), value });
      return value;
    };
    return {
      menuId: menu.menuId,
      // r113 menu-r113-7: "since 19 Nov" is said on the house's clock, so the zone comes with the reply.
      ...houseZoneOf((data as { timezone?: unknown } | null)?.timezone, null),
      ...(await tillPrices(this.dbService.supabase, { house: restaurantId, lines: menu.items as never, currency: (data as { currency?: unknown } | null)?.currency }, now, read)),
    };
  }

  /** r113 menu-g1: the 28-day till read for tillCoverage, per house, for 10 minutes (the till price's rule). */
  private readonly coverageCache = new Map<string, { at: number; value: TillReads }>();

  /**
   * r113 menu-g1: what the till sells that no current line has, and the current
   * lines it has not rung (till-coverage.ts). Read-only; owner or manager.
   * The menu, its made-current moment and the house's zone are read fresh.
   */
  async tillCoverage(
    restaurantId: string,
    now: Date = new Date(),
  ): Promise<TillCoverage & { menuId: string | null; timezone: string | null; timezoneReason: string | null; reason: string | null }> {
    const menu = await this.getMenu(restaurantId, { rawLine: false });
    const zone = await this.houseZone(restaurantId);
    const since = new Date(now.getTime() - COVER_WINDOW_DAYS * 86_400_000).toISOString();
    if (!menu.menuId) {
      return {
        menuId: null,
        ...zone,
        reason: "There is no current menu to set beside the till.",
        since,
        checksRead: 0,
        said: null,
        tillOnly: [],
        tillOnlyMore: 0,
        notCompared: [],
        notComparedMore: 0,
        notRung: null,
        judgedKinds: [],
        unjudgedKinds: [],
        notRungWhy: null,
        judgedLines: 0,
        unknownAge: 0,
      };
    }
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("made_current_at, created_at")
      .eq("id", menu.menuId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) throw new InternalServerErrorException(`When the menu became current could not be read just now. Try again (${error.message}).`);
    const hit = this.coverageCache.get(restaurantId);
    let read: TillReads;
    if (hit && now.getTime() - hit.at < TILL_CACHE_MS) read = hit.value;
    else {
      read = await readTillCoverage(this.dbService.supabase, restaurantId, now);
      this.coverageCache.set(restaurantId, { at: now.getTime(), value: read });
    }
    // made_current_at was never backfilled (migration 20260922230700), so a menu that was
    // current before ADR 0193 has none: its own created_at is when it began.
    const row = data as { made_current_at?: unknown; created_at?: unknown } | null;
    const madeCurrentAt = row?.made_current_at ?? row?.created_at;
    return {
      menuId: menu.menuId,
      ...zone,
      reason: null,
      ...tillCoverage({
        house: restaurantId,
        lines: menu.items as never,
        checks: read.checks,
        mappings: read.mappings,
        capped: read.capped,
        since: read.since,
        now,
        madeCurrentAt: typeof madeCurrentAt === "string" ? madeCurrentAt : null,
      }),
    };
  }

  /**
   * Discards one line from the active menu (ADR 0160 sec110 item 7). A soft
   * remove — `status = 'discarded'` (migration 20260922230100) — never a
   * DELETE: what it cost and who added it stays in the record, `getMenu`
   * just stops serving it as live. Tenant-scoped by `restaurantId`, taken
   * from the URL path (the controller's `:restaurantId`, matched against the
   * JWT by `JwtAuthGuard` before this ever runs) — never from the body, and
   * the row's own `restaurant_id` is checked again here so a menu item id
   * from a different restaurant 404s rather than silently discarding
   * someone else's line.
   */
  /** r112 menu-g1: mark a current line sold out for today, or clear it (menu-sold-out.ts). Any member. */
  async setSoldOut(restaurantId: string, menuItemId: string, userId: string, soldOut: boolean): Promise<SoldOutReply> {
    const zone = await this.houseZone(restaurantId);
    return setLineSoldOut(this.dbService.supabase, { restaurantId, menuItemId, userId, soldOut, ...zone });
  }

  async discardMenuItem(
    restaurantId: string,
    menuItemId: string,
  ): Promise<{ menuItemId: string; status: "discarded" }> {
    const { data: row, error: readErr } = await this.dbService.supabase
      .from("menu_items")
      .select("id, restaurant_id, status")
      .eq("id", menuItemId)
      .maybeSingle();

    if (readErr) {
      throw new InternalServerErrorException(
        `The menu line could not be looked up just now, so it was not discarded. Nothing was changed. Try again (${readErr.message}).`,
      );
    }
    if (!row || row.restaurant_id !== restaurantId) {
      throw new NotFoundException("No menu item of this restaurant");
    }

    // The house again on the write, not only on the read above: the write is
    // what must never land on another house's row.
    const { error: writeErr } = await this.dbService.supabase
      .from("menu_items")
      .update({ status: "discarded" })
      .eq("id", menuItemId)
      .eq("restaurant_id", restaurantId);

    if (writeErr) {
      throw new InternalServerErrorException(
        `The menu line could not be discarded just now. It is still on the menu and nothing was changed. Try again (${writeErr.message}).`,
      );
    }

    return { menuItemId, status: "discarded" };
  }

  /**
   * Brings a discarded line back (r107 menu-4, DD-r106-18). The undo of
   * `discardMenuItem`: the row was kept. A discard writes only the status and
   * leaves `review_notes`, so a line that was flagged (a manager's correction,
   * a line added by hand, one past the free plan's limit) goes back to
   * `flagged` and keeps saying why; any other line goes back to `approved`.
   * ONLY the line's status is written: restoring never
   * touches the house's inventory or its sale state; a drink a manager took off
   * sale stays off sale.
   *   - another house's line, or none: 404 (the house is the caller's own);
   *   - a line that is not discarded: 409, nothing changed;
   *   - a line whose menu is no longer the house's current one: 409 (it was
   *     superseded; the line stays on that kept menu, which is not the live one).
   */
  async restoreMenuItem(
    restaurantId: string,
    menuItemId: string,
  ): Promise<{ menuItemId: string; status: "approved" | "flagged" }> {
    const { data: row, error: readErr } = await this.dbService.supabase
      .from("menu_items")
      .select("id, restaurant_id, status, menu_id, review_notes")
      .eq("id", menuItemId)
      .maybeSingle();
    if (readErr) {
      throw new InternalServerErrorException(
        `The menu line could not be looked up just now, so it was not put back. Nothing was changed. Try again (${readErr.message}).`,
      );
    }
    if (!row || row.restaurant_id !== restaurantId) {
      throw new NotFoundException("No menu item of this restaurant");
    }
    if (row.status !== "discarded") {
      throw new ConflictException("This line is not taken off the list, so there is nothing to put back. Nothing was changed.");
    }
    const { data: menu, error: menuErr } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, status")
      .eq("id", row.menu_id)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (menuErr) {
      throw new InternalServerErrorException(
        `The menu this line was on could not be looked up just now, so it was not put back. Nothing was changed. Try again (${menuErr.message}).`,
      );
    }
    if (!menu || menu.status !== "active") {
      throw new ConflictException(
        "The menu this line was on is no longer the current one, so it cannot be put back on the menu. Nothing was changed.",
      );
    }
    const why = flagReasonOf("flagged", row.review_notes);
    const status: "approved" | "flagged" = why && why.reason !== "unknown" ? "flagged" : "approved";
    const { data: written, error: writeErr } = await this.dbService.supabase
      .from("menu_items")
      .update({ status })
      .eq("id", menuItemId)
      .eq("restaurant_id", restaurantId)
      .eq("status", "discarded")
      .select("id");
    if (writeErr) {
      throw new InternalServerErrorException(
        `The menu line could not be put back just now. It is still off the list and nothing was changed. Try again (${writeErr.message}).`,
      );
    }
    if (!written || written.length === 0) {
      throw new ConflictException("This line changed while it was being put back, so nothing was changed. Read the menu again.");
    }
    return { menuItemId, status };
  }

  /**
   * Whether a menu line sits on the house's CURRENT menu. The controller asks
   * before a non-price correction: renaming a current-menu line also renames the
   * linked inventory good house-wide, so it is an owner's or a manager's act;
   * a draft line stays open to staff for the onboarding review. An unknown line
   * is false (reviewMenuItem answers its 404); an unreadable one is said.
   */
  async lineIsOnCurrentMenu(menuItemId: string, restaurantId: string): Promise<boolean> {
    const { data: line, error } = await this.dbService.supabase
      .from("menu_items")
      .select("menu_id")
      .eq("id", menuItemId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      throw new InternalServerErrorException(
        `The menu line could not be looked up just now, so the correction was not saved. Nothing was changed. Try again (${error.message}).`,
      );
    }
    const menuId = (line as { menu_id?: string } | null)?.menu_id;
    if (!menuId) return false;
    const { data: menu, error: menuErr } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("status")
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (menuErr) {
      throw new InternalServerErrorException(
        `The line's menu could not be looked up just now, so the correction was not saved. Nothing was changed. Try again (${menuErr.message}).`,
      );
    }
    return (menu as { status?: string } | null)?.status === "active";
  }

  /**
   * The lines taken off the current menu, so the way back survives a reload (r110 menu-4).
   * Names only: no price, no raw line, no cost. The house's own lines on its active menu;
   * a menu with no discarded line is an empty list, a failed read is a 500 in words (never
   * an empty list that reads as "nothing taken off"). At most 500 are sent and `truncated`
   * says when there were more.
   */
  async listDiscardedLines(restaurantId: string): Promise<{ lines: Array<{ id: string; name: string }>; truncated: boolean }> {
    const { data: menu, error: menuErr } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("status", "active")
      .maybeSingle();
    if (menuErr) {
      throw new InternalServerErrorException(
        `The lines taken off the menu could not be read just now. Try again (${menuErr.message}).`,
      );
    }
    if (!menu) return { lines: [], truncated: false };
    const { data, error } = await this.dbService.supabase
      .from("menu_items")
      .select("id, name")
      .eq("menu_id", menu.id)
      .eq("restaurant_id", restaurantId)
      .eq("status", "discarded")
      .order("name", { ascending: true })
      .limit(501);
    if (error) {
      throw new InternalServerErrorException(
        `The lines taken off the menu could not be read just now. Try again (${error.message}).`,
      );
    }
    const rows = (data ?? []) as Array<{ id: string; name: string | null }>;
    return {
      lines: rows.slice(0, 500).map((r) => ({ id: r.id, name: r.name ?? "A line" })),
      truncated: rows.length > 500,
    };
  }

  /**
   * Applies a manager's inline correction to one menu_items field.
   *
   * The edit takes effect immediately for this restaurant's own inventory
   * (managers are trusted for their own data) and is logged as an
   * override_events row against the item's submission for global governance
   * review — it does NOT mutate the shared master_wine_library row, since
   * other restaurants may be matched to the same provisional wine.
   */
  async reviewMenuItem(
    menuItemId: string,
    userId: string,
    callerRestaurantId: string | null | undefined,
    dto: ReviewMenuItemDto,
  ): Promise<{
    menuItemId: string;
    fieldName: string;
    newValue: string;
    priceSync?: MenuPriceSync;
    priceSyncError?: string | null;
    priceHeld?: HeldKind[];
  }> {
    // TENANT CHECK (ADR 0193, fixed before this route could write a price).
    // `PATCH /menus/items/:id` names no restaurant, so `JwtAuthGuard`'s
    // path/body comparison has nothing to compare, and this lookup used to run
    // on the id ALONE: a caller authenticated for any house could correct --
    // and, from this build on, re-price -- another house's menu line by its
    // id. The house now comes from the verified token and the row is read
    // scoped to it; a foreign or unknown id is the same 404, so the route does
    // not confirm another house's ids exist. No house on the token is refused.
    if (!callerRestaurantId) {
      throw new ForbiddenException(
        "This session is not attached to a restaurant, so no menu line can be corrected.",
      );
    }
    const { data: menuItem, error } = await this.dbService.supabase
      .from("menu_items")
      .select("*")
      .eq("id", menuItemId)
      .eq("restaurant_id", callerRestaurantId)
      .maybeSingle();

    if (error) {
      throw new InternalServerErrorException(
        `The menu line could not be looked up just now, so the correction was not saved. Nothing was changed. Try again (${error.message}).`,
      );
    }
    if (!menuItem || menuItem.restaurant_id !== callerRestaurantId) {
      throw new NotFoundException("No menu item of this restaurant");
    }

    const oldValue = (menuItem as Record<string, unknown>)[dto.fieldName];
    const isPrice = PRICE_FIELDS.has(dto.fieldName);
    // A price is read by typedMenuPrice (one reader, menu-price.ts), which says a
    // negative first; a second printed name may be stored as none (null).
    let newValueTyped: string | number | null = dto.newValue;
    if (isPrice) {
      const price = typedMenuPrice(dto.newValue);
      if ("refused" in price) throw new BadRequestException(price.refused);
      newValueTyped = price.value;
    } else if (dto.fieldName === "printed_name_alt") {
      // The second printed name is stored by the read's own rule (keepNameAlt):
      // blank, or the same name as the line's, is NONE (null), so a wrong alt
      // can be cleared and "Lentil soup · Lentil soup" is never printed. Over
      // the column's limit is said, never a database 500 that says "Try again".
      const typed = String(dto.newValue ?? "").replace(/\s+/g, " ").trim();
      if (typed.length > NAME_ALT_MAX) {
        throw new BadRequestException(
          `The second name can be at most ${NAME_ALT_MAX} characters; this one is ${typed.length}. Nothing was changed.`,
        );
      }
      newValueTyped = keepNameAlt(menuItem.name, typed);
    } else if (!String(dto.newValue ?? "").trim()) {
      throw new BadRequestException("The new value is empty. Nothing was changed.");
    }

    const { error: updateErr } = await this.dbService.supabase
      .from("menu_items")
      .update({
        [dto.fieldName]: newValueTyped,
        status: "flagged",
        review_notes: `Manager corrected ${dto.fieldName}`,
        // A manager correcting the price IS the look the blank-price flag
        // asked for (founder, 2026-09-21, answer 3): the flag is answered.
        ...(isPrice ? { price_flag: null, price_flag_note: null } : {}),
      })
      .eq("id", menuItemId)
      .eq("restaurant_id", callerRestaurantId);

    if (updateErr) {
      throw new InternalServerErrorException(
        `The correction could not be saved just now. Nothing was changed. Try again (${updateErr.message}).`,
      );
    }

    // Keep the restaurant's own inventory display name in sync.
    if (dto.fieldName === "name" && menuItem.inventory_item_id) {
      await this.dbService.supabase
        .from("restaurant_inventory")
        .update({ wine_name: dto.newValue })
        .eq("id", menuItem.inventory_item_id)
        .eq("restaurant_id", callerRestaurantId);
    }

    // A PRICE correction is a menu update, and a menu update changes the
    // house's own price (ADR 0193, founder 2026-09-21: "it could be changed
    // every time a menu is updated") -- when the line is on the CURRENT menu.
    // A kept menu that is not current does not set the house's price (menu
    // versions). Written through set_house_menu_price as change_source
    // 'import', dated now, by the person on the token. Who may correct a
    // price at all (owner or manager) is the controller's check.
    let priceSync: MenuPriceSync | undefined;
    let priceSyncError: string | null = null;
    let priceHeld: HeldKind[] = [];
    let lineMenuCurrent = false;
    if (isPrice) {
      const { data: lineMenu, error: lineMenuErr } = await this.dbService.supabase
        .from("restaurant_menus")
        .select("status")
        .eq("id", menuItem.menu_id)
        .eq("restaurant_id", callerRestaurantId)
        .maybeSingle();
      if (lineMenuErr) {
        // The line is already corrected; whether the house price should
        // follow is unknown, and that is said, not guessed.
        priceSync = "failed";
        priceSyncError = `the line's menu could not be read, so the house price was not updated: ${lineMenuErr.message}`;
      } else {
        lineMenuCurrent = (lineMenu as { status?: string } | null)?.status === "active";
      }
    }
    if (isPrice && priceSync === undefined) {
      if (!lineMenuCurrent) {
        priceSync = "not_current";
      } else if (isKitchenItem(menuItem as InsertedMenuItem)) {
        // A dish's price lives on its menu line only (#1085): there is no
        // house price for it, and saying "not matched to a wine" was wrong.
        priceSync = "kitchen_line";
      } else if (!menuItem.inventory_item_id) {
        priceSync = "not_linked";
      } else {
        try {
          const r = await setHouseMenuPrice(this.dbService.supabase, {
            restaurantId: callerRestaurantId,
            inventoryId: menuItem.inventory_item_id,
            ...(dto.fieldName === "bottle_price"
              ? { bottle: newValueTyped as number }
              : { glass: newValueTyped as number }),
            source: "import",
            changedBy: userId,
            reason: `${MENU_LINE_CORRECTED} (${dto.fieldName})`,
            menuId: menuItem.menu_id ?? null,
          });
          priceSync = r.outcome;
          priceHeld = r.held;
        } catch (err) {
          priceSync = "failed";
          priceSyncError = err instanceof Error ? err.message : String(err);
          this.logger.error(
            `menu_item ${menuItemId}: the house price was not updated: ${priceSyncError}`,
          );
        }
      }
    }

    if (menuItem.submission_id) {
      const { error: overrideErr } = await this.dbService.supabase
        .from("override_events")
        .insert({
          submission_id: menuItem.submission_id,
          actor_id: userId,
          field_name: dto.fieldName,
          old_value:
            oldValue !== null && oldValue !== undefined
              ? String(oldValue)
              : null,
          new_value: newValueTyped === null ? "" : String(newValueTyped),
          reason: "Manager correction during menu import review",
          promotion_status: "pending",
        });

      if (overrideErr) {
        this.logger.warn(
          `Failed to log override_event for menu_item ${menuItemId} (non-fatal): ${overrideErr.message}`,
        );
      }
    }

    return {
      menuItemId,
      fieldName: dto.fieldName,
      // What was stored, so a page says the price it now holds ("45,50" -> "45.5").
      newValue: newValueTyped === null ? "" : String(newValueTyped),
      ...(priceSync !== undefined ? { priceSync, priceSyncError, priceHeld } : {}),
    };
  }

  /**
   * Read path for the interactive menu (decision 39 — the menus module had
   * no GET at all, which is why no menu page could exist). Returns the
   * restaurant's active menu with its items, newest first within category.
   * A line's raw line is sent only when `view.rawLine` says so (default: not);
   * a reply without it says `rawLineWithheld: true`.
   */
  async getMenu(
    restaurantId: string,
    view: LineView = { rawLine: false },
  ): Promise<{
    menuId: string | null;
    name: string | null;
    status: string | null;
    items: Array<Record<string, unknown>>;
    rawLineWithheld?: true;
    /** r113 menu-r113-g7: when the current menu replaced an older one (the "what changed" cue), else null. */
    changedSince?: string | null;
    /** True when the cue's one id-only lookup failed: the page says so (ADR 0020), it never hides the cue as "none". */
    changedSinceUnread?: true;
  }> {
    const { data: menu, error: menuErr } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, name, status, made_current_at")
      .eq("restaurant_id", restaurantId)
      .eq("status", "active")
      .maybeSingle();

    if (menuErr) {
      throw new InternalServerErrorException(
        `The current menu could not be read just now. Try again (${menuErr.message}).`,
      );
    }
    const withheld = view.rawLine ? {} : { rawLineWithheld: true as const };
    if (!menu) return { menuId: null, name: null, status: null, items: [], ...withheld };

    // A discarded line (migration 20260922230100, ADR 0160 sec110 item 7) is
    // a soft remove: the row stays for the record, but this read path must
    // not keep serving it as live. Read in pages: PostgREST stops at 1000
    // rows without saying so, and a long wine list is exactly that long.
    const items = await this.readLines(menu.id, restaurantId, view);

    // r113 menu-r113-g7: whether this menu replaced one is known on first paint from one id-only
    // read, so the page shows the cue at once; the diff itself is read only when it is opened.
    const madeCurrentAt = (menu as { made_current_at?: string | null }).made_current_at ?? null;
    let changedSince: string | null = null;
    let changedSinceUnread = false;
    if (madeCurrentAt) {
      const { data: older, error: olderErr } = await this.dbService.supabase
        .from("restaurant_menus")
        .select("id")
        .eq("restaurant_id", restaurantId)
        .eq("status", "archived")
        .eq("retired_at", madeCurrentAt)
        .limit(1);
      if (olderErr) changedSinceUnread = true;
      else if (((older ?? []) as unknown[]).length > 0) changedSince = madeCurrentAt;
    }

    return {
      menuId: menu.id,
      name: menu.name,
      status: menu.status,
      items,
      changedSince,
      ...(changedSinceUnread ? { changedSinceUnread: true as const } : {}),
      ...withheld,
    };
  }

  /**
   * The house's CURRENT menu(s) and every live line on them — the set
   * `/promotions`' "On my menu" rung reads (founder item 36; research-filters
   * adversarial pass F1/F2). Only `status = 'active'` versions: a draft (read,
   * never chosen) or an archived menu (current once) is not "on my menu".
   * Production can hold more than one active menu for a house (ADR 0193's
   * migration adds no unique index), so this TOLERATES several and returns the
   * union — `getMenu`'s `.maybeSingle()` would throw there — and says so in
   * the log. Every line is read through `readLines` (keyset-paged; discarded
   * lines excluded), so a list past PostgREST's 1000-row stop is read whole.
   * `readAt` is when the menu became current, else when it was read, else its
   * own date — never a draft's `created_at` (F8).
   */
  async readCurrentMenus(restaurantId: string): Promise<{
    menus: Array<{ menuId: string; name: string | null; readAt: string | null }>;
    lines: Array<Record<string, unknown> & { menu_id: string }>;
  }> {
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id, name, made_current_at, extracted_at, menu_date")
      .eq("restaurant_id", restaurantId)
      .eq("status", "active");
    if (error) {
      throw new InternalServerErrorException(
        `The current menu could not be read just now. Try again (${error.message}).`,
      );
    }
    const actives = (data ?? []) as Array<{
      id: string;
      name: string | null;
      made_current_at: string | null;
      extracted_at: string | null;
      menu_date: string | null;
    }>;
    if (actives.length > 1) {
      this.logger.warn(
        `Restaurant ${restaurantId} has ${actives.length} active menus; reading their lines as one union`,
      );
    }
    const menus: Array<{ menuId: string; name: string | null; readAt: string | null }> = [];
    const lines: Array<Record<string, unknown> & { menu_id: string }> = [];
    for (const m of actives) {
      menus.push({ menuId: m.id, name: m.name ?? null, readAt: m.made_current_at ?? m.extracted_at ?? m.menu_date ?? null });
      for (const line of await this.readLines(m.id, restaurantId)) lines.push({ ...line, menu_id: m.id });
    }
    return { menus, lines };
  }

  /**
   * Every live line of one menu of this house, keyset-paged on id and then
   * put in the menu's printed order (`line_no`, then id; r108 menu-g14). A failed page is an error, never
   * a shorter menu. Each row goes through `lineForViewer`: the allowlisted
   * keys and `kitchen_line` for everyone, the raw line only when the caller
   * says the viewer may see it (default: not). The plan, make-current and
   * readCurrentMenus readers pass no view, so they get no raw line.
   */
  private async readLines(
    menuId: string,
    restaurantId: string,
    view: LineView = { rawLine: false },
  ): Promise<Array<Record<string, unknown>>> {
    const out: Array<Record<string, unknown>> = [];
    let after: string | null = null;
    for (;;) {
      let q = this.dbService.supabase
        .from("menu_items")
        .select(LINE_SELECT)
        .eq("menu_id", menuId)
        .eq("restaurant_id", restaurantId)
        .neq("status", "discarded");
      if (after) q = q.gt("id", after);
      const { data, error } = await q.order("id", { ascending: true }).limit(PAGE_ROWS);
      if (error) {
        throw new InternalServerErrorException(
          `The current menu's lines could not be read just now. Try again (${error.message}).`,
        );
      }
      const rows = (data ?? []) as Array<Record<string, unknown>>;
      out.push(...rows);
      if (rows.length < PAGE_ROWS) break;
      after = String(rows[rows.length - 1].id);
    }
    // r108 menu-g14: the menu's printed order, after the whole read (the
    // paging stays on id). Section-then-name lost the order the menu prints.
    out.sort(byPrintedOrder);
    return out.map((row) => lineForViewer(row, view));
  }

  // ── Menu versions (ADR 0193; founder 2026-09-21, answer 7) ────────────────

  /**
   * Every menu this house has read, newest first, with the current one and the
   * last one used named. The founder: keep ALL menu extractions, accessible
   * over time; a "current menu" and the "last one used". A failed read is an
   * error, never an empty history.
   */
  async listVersions(restaurantId: string): Promise<{
    current: MenuVersion | null;
    lastUsed: MenuVersion | null;
    versions: MenuVersion[];
    namesReadable: boolean;
    namesReason: string | null;
    timezone: string | null;
    timezoneReason: string | null;
    /** Whether the current menu is due for a newer read by its own cadence (menu r104 g1); null = nothing to say. */
    due: MenuDue | null;
    /**
     * Failed reads taken off the list, newest taken off first (r108 menu-2, DD-r108-59): the way back
     * (`POST /menu-versions/:id/restore`) stays reachable after the 4 s sentence and after a reload.
     */
    takenOff: MenuVersion[];
  }> {
    await this.sweepStaleReads(restaurantId);
    const all: Array<Record<string, any>> = [];
    let after: string | null = null;
    for (;;) {
      const { data, error } = await this.withVersionColumns((full) => {
        let q = this.dbService.supabase
          .from("restaurant_menus")
          .select(full ? VERSION_SELECT : VERSION_SELECT_WITHOUT_WARNINGS)
          .eq("restaurant_id", restaurantId);
        if (after) q = q.gt("id", after);
        return q.order("id", { ascending: true }).limit(PAGE_ROWS);
      });
      if (error) throw menusUnreadable(error);
      const page = (data ?? []) as Array<Record<string, any>>;
      all.push(...page);
      if (page.length < PAGE_ROWS) break;
      after = String(page[page.length - 1].id);
    }
    // A failed read that was taken off the list is retired, not shown.
    const rows = all.filter((r) => !isRemovedFailedRead(r));
    const off = all.filter((r) => isRemovedFailedRead(r));
    const { names, error: namesError } = await this.namesOf(
      [...rows, ...off].flatMap((r) => [r.extracted_by, r.made_current_by, r.retired_by]),
    );
    const live = await this.liveLineCounts(restaurantId, rows);
    const versions = rows
      .map((r) => this.toVersion(r, names, live))
      .sort((a, b) => String(b.extractedAt ?? b.createdAt ?? "").localeCompare(String(a.extractedAt ?? a.createdAt ?? "")));
    const current = versions.find((v) => v.current) ?? null;
    const lastUsed =
      versions
        .filter((v) => v.status === "archived" && v.retiredAt)
        .sort((a, b) => String(b.retiredAt).localeCompare(String(a.retiredAt)))[0] ?? null;
    const zone = await this.houseZone(restaurantId);
    // A newer read already kept as a draft, or still reading, answers the reminder: say nothing, never a second billed read (r104).
    const madeAt = current?.madeCurrentAt ? Date.parse(current.madeCurrentAt) : NaN;
    const newerRead = versions.some(
      (v) =>
        !v.current &&
        v.status === "draft" &&
        v.readState !== "failed" &&
        Date.parse(String(v.extractedAt ?? v.createdAt)) > madeAt,
    );
    return {
      current,
      lastUsed,
      versions,
      namesReadable: namesError === null,
      namesReason: namesError === null ? null : `who read or chose these menus could not be named: ${namesError}`,
      ...zone,
      due: current && !newerRead ? menuDueState(current.cadence, current.madeCurrentAt, new Date(), zone.timezone) : null,
      takenOff: off
        .map((r) => this.toVersion(r, names))
        .sort((a, b) => String(b.retiredAt ?? "").localeCompare(String(a.retiredAt ?? ""))),
    };
  }

  /**
   * One kept menu of this house and its lines. Another house's id is a 404.
   * A line's raw line is sent only when `view.rawLine` says so (default: not);
   * a reply without it says `rawLineWithheld: true`.
   */
  async getVersion(
    restaurantId: string,
    menuId: string,
    view: LineView = { rawLine: false },
  ): Promise<{
    version: MenuVersion;
    items: Array<Record<string, unknown>>;
    namesReadable: boolean;
    namesReason: string | null;
    rawLineWithheld?: true;
  }> {
    // The lines need only the ids, so they start with the row read. They are
    // awaited after the row and the names, so a foreign id is still the 404
    // first and a lines failure still surfaces. An early rejection while the
    // row read throws first is swallowed (it would otherwise be unhandled).
    const linesRead = this.readLines(menuId, restaurantId, view);
    linesRead.catch(() => undefined);
    const row = await this.readVersionRow(restaurantId, menuId);
    const { names, error } = await this.namesOf([row.extracted_by, row.made_current_by, row.retired_by]);
    return {
      version: this.toVersion(row, names),
      items: await linesRead,
      namesReadable: error === null,
      namesReason: error === null ? null : `who read or chose this menu could not be named: ${error}`,
      ...(view.rawLine ? {} : { rawLineWithheld: true as const }),
    };
  }

  /**
   * A short-lived link to the kept source file (the photo, PDF or CSV the menu
   * was read from). A version with no kept source says why (404 with the
   * stored reason), never an empty link.
   */
  async sourceUrl(
    restaurantId: string,
    menuId: string,
  ): Promise<{ url: string; expiresInSeconds: number; mime: string | null }> {
    const row = await this.readVersionRow(restaurantId, menuId);
    if (!row.source_path) {
      throw new NotFoundException(
        row.source_failure
          ? `This menu's source was not kept: ${row.source_failure}`
          : row.source_method === "manual"
            ? "This menu was typed in, so there is no source file."
            : "This menu was read before menus were kept, so there is no source file.",
      );
    }
    const { data, error } = await this.dbService.supabase.storage
      .from(SOURCE_BUCKET)
      .createSignedUrl(row.source_path, SOURCE_URL_SECONDS);
    if (error || !data?.signedUrl) {
      throw new InternalServerErrorException(
        `A link to this menu's source could not be made: ${error?.message ?? "no link returned"}`,
      );
    }
    return { url: data.signedUrl, expiresInSeconds: SOURCE_URL_SECONDS, mime: row.source_mime ?? null };
  }

  /**
   * What choosing this menu WOULD do (ADR 0193 round 3, L13): per line and per
   * kind, the house price, the menu price and the planned result; for a price
   * that would be replaced, who set it and when; every lock that holds a kind;
   * and every open lock whose wine is not on this menu. The founder,
   * 2026-09-21: "add a section to that where you can lock price, but wha f that
   * menu item disappears?" -- this is that section's data. Nothing is written.
   * A failed read is a 5xx, so make-current cannot go ahead on a plan nobody
   * saw (L25).
   */
  async planFor(restaurantId: string, menuId: string, opts: { margin?: boolean } = {}): Promise<MenuPlan> {
    const row = await this.readVersionRow(restaurantId, menuId);
    assertReadFinished(row);
    const lines = (await this.readLines(menuId, restaurantId)) as unknown as InsertedMenuItem[];
    const plan = await this.computePlan(restaurantId, menuId, row.status === "active", lines, readMomentOf(row));
    // r109 menu-g4: the margins, after the fingerprint was made (computePlan),
    // and only for a reader who may see cost (the controller's check).
    let marginReason: string | null = null;
    for (const l of plan.lines) {
      l.bottle.margin = null;
      l.glass.margin = null;
    }
    if (opts.margin) {
      const ids = plan.lines.map((l) => l.inventoryId).filter((id): id is string => !!id);
      const inputs = ids.length > 0 ? await readMarginInputs(this.dbService.supabase, restaurantId, ids) : null;
      if (inputs && inputs.error !== null) {
        marginReason = `The margins are not shown: ${inputs.error}.`;
        this.logger.warn(`menu ${menuId}: ${marginReason}`);
      } else if (inputs) {
        for (const l of plan.lines) {
          const m = planLineMargin(inputs, l.inventoryId, {
            houseBottle: l.bottle.housePrice,
            houseGlass: l.glass.housePrice,
            menuBottle: l.bottle.menuPrice,
            menuGlass: l.glass.menuPrice,
          });
          l.bottle.margin = m.bottle;
          l.glass.margin = m.glass;
        }
      }
    }
    // r115 menu-g1: prices that look misread, after the fingerprint was made
    // (computePlan), like the margins. Prices, not costs: every reader sees them.
    const misread = planMisreads(plan);
    // Names are for reading the plan; they never decide it (the fingerprint
    // leaves them out). A failed read is said.
    const ids = new Set<string>();
    for (const l of plan.lines) {
      for (const k of [l.bottle, l.glass]) {
        if (k.lastSet?.by.userId) ids.add(k.lastSet.by.userId);
        if (k.lock?.lockedBy.userId) ids.add(k.lock.lockedBy.userId);
      }
    }
    for (const d of plan.dormantLocks) if (d.lockedBy.userId) ids.add(d.lockedBy.userId);
    const { names, error } = await this.namesOf([...ids]);
    const named = (p: PlanPerson): PlanPerson => ({ userId: p.userId, name: p.userId ? (names.get(p.userId) ?? null) : null });
    for (const l of plan.lines) {
      for (const k of [l.bottle, l.glass]) {
        if (k.lastSet) k.lastSet.by = named(k.lastSet.by);
        if (k.lock) k.lock.lockedBy = named(k.lock.lockedBy);
      }
    }
    for (const d of plan.dormantLocks) d.lockedBy = named(d.lockedBy);
    return {
      ...plan,
      namesReadable: error === null,
      namesReason: error === null ? null : `the people named in this plan could not be named: ${error}`,
      marginReason,
      misread,
      ...(await this.houseZone(restaurantId)),
    };
  }

  /**
   * The plan itself, from what the house holds NOW. Shared by `planFor` (the
   * page) and `makeCurrent` (which recomputes it and compares fingerprints).
   * Every read that decides it throws on failure: a plan with a hole in it is
   * not a plan.
   */
  private async computePlan(
    restaurantId: string,
    menuId: string,
    current: boolean,
    lines: InsertedMenuItem[],
    readAt: string | null,
  ): Promise<MenuPlan> {
    const client = this.dbService.supabase;
    const fail = (what: string, message: string): never => {
      throw new InternalServerErrorException(
        `What choosing this menu would do could not be worked out, so nothing was changed: ${what} could not be read (${message}).`,
      );
    };

    // The house's wines, every one (keyset-paged): which line lands on which row.
    const house = new Map<string, Record<string, any>>();
    // Every row by its id too: a line linked to a good whose row names no
    // library wine (a house gin) is planned on that row, as the carry does.
    const byInventory = new Map<string, Record<string, any>>();
    {
      let after: string | null = null;
      for (;;) {
        let q = client
          .from("restaurant_inventory")
          .select("id, master_wine_id, wine_name, is_active, deleted_at, menu_price_current, menu_price_glass, master_wine_library(vintage)")
          .eq("restaurant_id", restaurantId);
        if (after) q = q.gt("id", after);
        const { data, error } = await q.order("id", { ascending: true }).limit(PAGE_ROWS);
        if (error) fail("the house's wines", error.message);
        const rows = (data ?? []) as Array<Record<string, any>>;
        for (const r of rows) {
          if (r.master_wine_id) house.set(String(r.master_wine_id), r);
          byInventory.set(String(r.id), r);
        }
        if (rows.length < PAGE_ROWS) break;
        after = String(rows[rows.length - 1].id);
      }
    }

    const lockRead = await readOpenLocks(client, restaurantId);
    if (lockRead.error !== null) fail("the house's price locks", lockRead.error);
    const locks = new Map<string, OpenLock>(lockRead.locks.map((l) => [`${l.inventoryId}:${l.kind}`, l]));
    const lockedWines = new Set(lockRead.locks.map((l) => l.inventoryId));

    // Who last changed each kind of a price. The history trigger snapshots BOTH
    // kinds on every change and writes no row for a wine created with no price,
    // so a row says who changed a kind only where its value for that kind
    // differs from the row before it. Closed rows are read too, for the wines
    // on this plan only (chunked, and paged past the row cap).
    const planWines = new Set<string>();
    for (const line of lines) {
      if (isKitchenItem(line)) continue;
      const r = line.wine_library_id
        ? house.get(line.wine_library_id)
        : line.inventory_item_id
          ? byInventory.get(String(line.inventory_item_id))
          : null;
      if (r) planWines.add(String(r.id));
    }
    type HistoryRow = { by: string | null; at: string | null; to: string | null; source: string | null; reason: string | null; menuId: string | null; bottle: number | null; glass: number | null };
    const history = new Map<string, HistoryRow[]>();
    {
      const ids = [...planWines];
      for (let at = 0; at < ids.length; at += HISTORY_ID_CHUNK) {
        const chunk = ids.slice(at, at + HISTORY_ID_CHUNK);
        let after: string | null = null;
        for (;;) {
          let q = client
            .from("menu_price_versions")
            .select("id, inventory_id, changed_by, effective_from, effective_to, change_source, reason, menu_id, bottle_price, glass_price")
            .eq("restaurant_id", restaurantId)
            .in("inventory_id", chunk);
          if (after) q = q.gt("id", after);
          const { data, error } = await q.order("id", { ascending: true }).limit(PAGE_ROWS);
          if (error) fail("who set the house's prices", error.message);
          const rows = (data ?? []) as Array<Record<string, any>>;
          for (const r of rows) {
            const key = String(r.inventory_id);
            const list = history.get(key) ?? [];
            list.push({
              by: r.changed_by ?? null,
              at: r.effective_from ?? null,
              to: r.effective_to ?? null,
              source: r.change_source ?? null,
              reason: r.reason ?? null,
              menuId: r.menu_id ?? null,
              bottle: linePrice(r.bottle_price),
              glass: linePrice(r.glass_price),
            });
            history.set(key, list);
          }
          if (rows.length < PAGE_ROWS) break;
          after = String(rows[rows.length - 1].id);
        }
      }
    }
    const lastChangeOf = (wineId: string, kind: "bottle" | "glass") => {
      const rows = [...(history.get(wineId) ?? [])].sort(
        (x, y) =>
          Date.parse(x.at ?? "") - Date.parse(y.at ?? "") ||
          (x.to === null ? 1 : 0) - (y.to === null ? 1 : 0),
      );
      let before: number | null = null;
      let found: { by: string | null; at: string | null; source: string | null; reason: string | null; menuId: string | null; cleared: boolean } | null = null;
      for (const r of rows) {
        const value = kind === "bottle" ? r.bottle : r.glass;
        const same = value === null || before === null ? value === before : Math.abs(value - before) < 0.005;
        if (!same) found = { by: r.by, at: r.at, source: r.source, reason: r.reason, menuId: r.menuId, cleared: value === null };
        before = value;
      }
      return found;
    };

    // The wines on the menu being REPLACED (every other active menu), for L18's "returned".
    const onReplaced = new Set<string>();
    // Every drink line of the menu being replaced, for "not on this file" (2d).
    const replacedLines: InsertedMenuItem[] = [];
    // Every kitchen line of the menu being replaced, for what changes for the dishes.
    const replacedKitchen: InsertedMenuItem[] = [];
    let replacing = false;
    if (!current) {
      const { data: actives, error: activeErr } = await client
        .from("restaurant_menus")
        .select("id")
        .eq("restaurant_id", restaurantId)
        .eq("status", "active");
      if (activeErr) fail("the current menu", activeErr.message);
      for (const m of (actives ?? []) as Array<{ id: string }>) {
        if (m.id === menuId) continue;
        replacing = true;
        for (const line of await this.readLines(m.id, restaurantId)) {
          if (line.wine_library_id) onReplaced.add(String(line.wine_library_id));
          else if (line.inventory_item_id) onReplaced.add(`good:${String(line.inventory_item_id)}`);
          const row = line as unknown as InsertedMenuItem;
          if (!isKitchenItem(row)) replacedLines.push(row);
          else replacedKitchen.push(row);
        }
      }
    }

    const counts = emptyPlanCounts();
    const onThisMenu = new Set<string>();
    const kitchenLines = lines
      .filter((line) => isKitchenItem(line))
      .map((line) => ({ menuItemId: line.id, name: line.name }));
    const planLines: PlanLine[] = lines.filter((line) => !isKitchenItem(line)).map((line) => {
      const wineId = line.wine_library_id ?? null;
      const row = wineId
        ? (house.get(wineId) ?? null)
        : line.inventory_item_id
          ? (byInventory.get(String(line.inventory_item_id)) ?? null)
          : null;
      if (row) onThisMenu.add(String(row.id));
      const menuB = linePrice(line.bottle_price);
      const menuG = linePrice(line.by_glass_price);
      const houseB = row ? linePrice(row.menu_price_current) : null;
      const houseG = row ? linePrice(row.menu_price_glass) : null;
      const kindPlan = (kind: "bottle" | "glass", menuPrice: number | null, housePrice: number | null): PlanKind => {
        const lock = row ? (locks.get(`${row.id}:${kind}`) ?? null) : null;
        let result: PlanResult;
        if (!wineId && !row) result = "not_linked";
        else if (!row) result = menuPrice === null ? "blank_never_priced" : "new_wine";
        else if (menuPrice === null) result = housePrice === null ? "blank_never_priced" : "blank_kept";
        else if (lock) result = "held_by_lock";
        else if (housePrice !== null && Math.abs(menuPrice - housePrice) < 0.005) result = "unchanged";
        else result = "change";
        counts[result] += 1;
        // The person who last changed THIS kind (or cleared it); nobody when no row ever held a price for it.
        const set = row && result === "change" ? lastChangeOf(String(row.id), kind) : null;
        return {
          kind,
          menuPrice,
          housePrice,
          result,
          lastSet: set ? { by: { userId: set.by, name: null }, at: set.at, source: set.source, cleared: set.cleared } : null,
          setAfterRead: !!set && setByAPersonAfter(set, readAt, menuId),
          lock: lock
            ? { lockId: lock.lockId, lockedPrice: lock.lockedPrice, lockedBy: { userId: lock.lockedBy, name: null }, lockedAt: lock.lockedAt }
            : null,
        };
      };
      const bottle = kindPlan("bottle", menuB, houseB);
      const glass = kindPlan("glass", menuG, houseG);
      // The same rule the carry writes (carryMenuPrice): answer 3, then answer 4.
      let flag: PriceFlag | null = null;
      if (wineId || row) {
        if ((menuB === null && houseB !== null) || (menuG === null && houseG !== null)) flag = "blank_kept_last_known";
        else if (menuB === null && menuG === null && houseB === null && houseG === null) flag = "blank_no_house_price";
      }
      const locked = !!row && lockedWines.has(String(row.id));
      const libVintage = row?.master_wine_library?.vintage ?? null;
      const readYear = yearOf(line.vintage);
      return {
        menuItemId: line.id,
        name: line.name,
        category: typeof line.category === "string" && line.category.trim() ? line.category : null,
        producer: line.producer ?? null,
        vintage: line.vintage ?? null,
        wineLibraryId: wineId,
        inventoryId: row ? String(row.id) : null,
        house: row
          ? {
              wineName: row.wine_name ?? null,
              vintage: typeof libVintage === "number" ? libVintage : null,
              active: row.is_active !== false && !row.deleted_at,
            }
          : null,
        bottle,
        glass,
        flag,
        returned:
          !current &&
          locked &&
          (!replacing || !onReplaced.has(wineId ? String(wineId) : `good:${String(line.inventory_item_id)}`)),
        vintageMismatch: locked && readYear !== null && typeof libVintage === "number" && readYear !== libVintage,
      };
    });

    const dormantLocks: DormantLock[] = lockRead.locks
      .filter((l) => !onThisMenu.has(l.inventoryId))
      .map((l) => {
        const w = byInventory.get(l.inventoryId) ?? null;
        return {
          lockId: l.lockId,
          inventoryId: l.inventoryId,
          kind: l.kind,
          lockedPrice: l.lockedPrice,
          lockedBy: { userId: l.lockedBy, name: null },
          lockedAt: l.lockedAt,
          wineName: w?.wine_name ?? null,
          active: w ? w.is_active !== false && !w.deleted_at : null,
        };
      });

    // NOT ON THIS FILE (2d). A replaced line is on this file when this menu
    // carries its wine. A name stands in for the wine only when one side is
    // unlinked: two lines that both name a wine are compared by the wine, so
    // "Barolo" 2015 replaced by "Barolo" 2018 (another library wine, which
    // choosing this menu does not carry onto the 2015 row) is listed. One
    // entry per wine (or per name, unlinked), in the replaced menu's order.
    // Nothing is written for them: L12.
    const idsHere = new Set<string>();
    const namesHere = new Set<string>();
    const unlinkedNamesHere = new Set<string>();
    for (const line of lines) {
      if (isKitchenItem(line)) continue;
      const name = foldMenuName(line.name);
      if (line.wine_library_id) idsHere.add(String(line.wine_library_id));
      else unlinkedNamesHere.add(name);
      namesHere.add(name);
    }
    const notOnThisFile: NotOnThisFile[] = [];
    const seen = new Set<string>();
    for (const line of replacedLines) {
      const wineId = line.wine_library_id ? String(line.wine_library_id) : null;
      const name = foldMenuName(line.name);
      const here = wineId ? idsHere.has(wineId) || unlinkedNamesHere.has(name) : namesHere.has(name);
      if (here) continue;
      const key = wineId ? `w:${wineId}` : `n:${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const row = wineId ? (house.get(wineId) ?? null) : null;
      const locked = row
        ? (["bottle", "glass"] as const).filter((k) => locks.has(`${row.id}:${k}`))
        : [];
      notOnThisFile.push({
        menuItemId: line.id,
        name: line.name,
        producer: line.producer ?? null,
        vintage: line.vintage ?? null,
        wineLibraryId: wineId,
        inventoryId: row ? String(row.id) : null,
        bottle: row ? linePrice(row.menu_price_current) : null,
        glass: row ? linePrice(row.menu_price_glass) : null,
        locked: [...locked],
        // A row the house deleted or set inactive still holds its prices, but
        // the house no longer sells the wine: the page says so.
        active: row ? row.is_active !== false && !row.deleted_at : null,
      });
    }

    const decisive = {
      menuId,
      lines: [...planLines]
        .sort((a, b) => a.menuItemId.localeCompare(b.menuItemId))
        .map((l) => [
          l.menuItemId,
          l.inventoryId,
          [l.bottle.result, l.bottle.menuPrice, l.bottle.housePrice, l.bottle.lock?.lockId ?? null],
          [l.glass.result, l.glass.menuPrice, l.glass.housePrice, l.glass.lock?.lockId ?? null],
        ]),
      dormant: dormantLocks.map((d) => d.lockId).sort(),
      kitchen: kitchenLines.map((k) => k.menuItemId).sort(),
      // The person is shown which wines stay as they are; a different list is
      // a different plan (L13), though nothing is written for them.
      notOnThisFile: notOnThisFile.map((n) => n.menuItemId).sort(),
    };
    return {
      menuId,
      current,
      readAt,
      generatedAt: new Date().toISOString(),
      fingerprint: crypto.createHash("sha256").update(JSON.stringify(decisive)).digest("hex"),
      lines: planLines,
      counts,
      dormantLocks,
      namesReadable: true,
      namesReason: null,
      kitchenLines,
      notOnThisFile,
      kitchenChanges: replacing
        ? menuDiff(
            replacedKitchen.map((l) => ({ ...l, kind: "kitchen" as const })),
            lines.filter((l) => isKitchenItem(l)).map((l) => ({ ...l, kind: "kitchen" as const })),
          )
        : null,
    };
  }

  /**
   * Make a kept menu the house's current one (founder, 2026-09-21: after a
   * photo and an extraction the person chooses whether it becomes the current
   * default menu). An owner's or a manager's act: the controller checks.
   *
   * THE PLAN FIRST (ADR 0193 round 3, L13). The caller sends the fingerprint
   * of the plan it showed; the plan is recomputed here, before the switch, and
   * a missing fingerprint (400) or a different one (409) changes nothing.
   *
   * `make_menu_current` (migrations 20260922230700, 20260922230800) does the
   * switch in one transaction under the house row's lock and returns the
   * moment of the choice. THEN every linked line reaches the house: its price
   * is written through set_house_menu_price DATED BY THE CHOICE
   * (`made_current_at`) and naming the menu (L11) -- an older menu chosen
   * again brings its prices back, except a kind a lock holds (L4), which is
   * reported and named (L15). A price someone set after the choice but before
   * its line was carried wins (`stale`, L14). A blank price keeps the house's
   * price and flags the line; a line with no price for a wine the house has
   * no price for is flagged too (answers 3 and 4).
   */
  async makeCurrent(
    restaurantId: string,
    menuId: string,
    userId: string,
    fingerprint?: string | null,
  ): Promise<{
    outcome: "made_current" | "already_current";
    menuId: string;
    previousMenuIds: string[];
    madeCurrentAt: string | null;
    lines: number;
    priceSync: Record<string, number>;
    flagged: number;
    failed: Array<{ menuItemId: string; name: string; error: string }>;
    held: Array<{
      menuItemId: string;
      name: string;
      kind: "bottle" | "glass";
      lockId: string;
      lockedPrice: number | null;
      lockedBy: string | null;
      lockedAt: string | null;
    }>;
    returned: Array<{ menuItemId: string; name: string }>;
  }> {
    if (typeof fingerprint !== "string" || fingerprint.trim() === "") {
      throw new BadRequestException(
        "Choosing the current menu names the plan it was shown (its fingerprint, from GET /menu-versions/:menuId/plan). Nothing was changed.",
      );
    }
    // The lines are read BEFORE the switch (last-call review, 2026-09-21). Read
    // after it, a failed read left the menu current with nothing carried, and
    // choosing it again answered "already_current" with zero lines: a switch
    // that could never be finished, reported as one that had been. Now a failed
    // read throws here and nothing is changed.
    // The lines and the version row need only the ids, so they are asked
    // together. Settled, not Promise.all, so the lines' failure still wins
    // when both fail, exactly as when the two reads ran one after the other.
    const [linesRead, versionRead] = await Promise.allSettled([
      this.readLines(menuId, restaurantId),
      this.readVersionRow(restaurantId, menuId),
    ]);
    if (linesRead.status === "rejected") throw linesRead.reason;
    if (versionRead.status === "rejected") throw versionRead.reason;
    const lines = linesRead.value as unknown as InsertedMenuItem[];
    const version = versionRead.value;
    // A read still going on, or one that failed (an empty scan is kept as a
    // failed read), is refused in its own words first (r103 menu-2).
    assertReadFinished(version);
    // A draft whose missed pages are being read again is still being filled:
    // made current now, the re-read's own check would delete the lines it added
    // from the current menu after they were carried (inventory seeded, prices
    // moved, the floor told). Refused in words until it ends or goes stale.
    if (version.status !== "active") await this.assertNotBeingReread(restaurantId, menuId);
    // A finished menu with no live line (every one discarded, or a sheet
    // emptied) would retire the house's real menu and put nothing in its place
    // (r102 menu-func-3). Said in words; nothing is changed.
    if (lines.length === 0 && version.status !== "active") {
      throw new BadRequestException(
        "A menu with no lines cannot be the current menu. Nothing was changed.",
      );
    }
    const plan = await this.computePlan(restaurantId, menuId, version.status === "active", lines, readMomentOf(version));
    if (plan.fingerprint !== fingerprint.trim()) {
      throw new ConflictException(
        "What choosing this menu would do has changed since it was shown (a price or a lock moved). Nothing was changed; look at the plan again.",
      );
    }
    // The house's par is read BEFORE the switch too (r102 review): it is the
    // one read addToInventory makes that can refuse, and read after the RPC a
    // refusal said "nothing was added" about a menu that was already current,
    // and the retry answered already_current with no lines.
    const thresholdMin = await this.getDefaultThresholdMin(restaurantId);
    const { data, error } = await this.dbService.supabase.rpc("make_menu_current", {
      p_restaurant_id: restaurantId,
      p_menu_id: menuId,
      p_actor: userId,
    });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "P0002") throw new NotFoundException("No menu of this restaurant by that id. Nothing was changed.");
      if (code === "22023") throw new BadRequestException(error.message);
      throw new InternalServerErrorException(`The menu was not made current: ${error.message}`);
    }
    const r = (data ?? {}) as { outcome?: string; previous_menu_ids?: string[]; made_current_at?: string | null };
    if (r.outcome !== "made_current" && r.outcome !== "already_current") {
      throw new InternalServerErrorException(
        "The menu switch returned no outcome; whether this menu is current is unknown.",
      );
    }
    const madeCurrentAt = typeof r.made_current_at === "string" ? r.made_current_at : null;
    const empty = {
      menuId,
      previousMenuIds: r.previous_menu_ids ?? [],
      madeCurrentAt,
      lines: 0,
      priceSync: {},
      flagged: 0,
      failed: [],
      held: [],
      returned: [],
    };
    // The setup's menu step is done when a menu is the house's, not when one was read.
    await this.markMenuUploaded(restaurantId);
    // The floor is told once, by the call that made the switch (r111 menu-g5):
    // a second choice of the same menu answers `already_current` and tells no one.
    if (r.outcome === "made_current") {
      await this.tellMenuChanged(restaurantId, menuId, r.previous_menu_ids ?? [], lines, madeCurrentAt);
    }
    // CHOOSING A CURRENT MENU AGAIN FINISHES ITS CARRY (r28 G1, r102 menu-func-2).
    // A carry cut off part-way (a deploy, a timed-out or refused price call)
    // could never be finished from any screen. One rule, one path: a menu
    // already current carries only the lines whose house price still differs
    // (linesStillToCarry), dated by the original choice, so a price someone set
    // since stands ("stale"), a lock still holds, and a carried line is not
    // written twice. A menu that is fully carried changes nothing.
    // The writer's staleness covers both kinds, so a glass edit since the
    // choice also answers the uncarried bottle "stale": on a re-carry that one
    // is sent to failed (failFalseStale, #2451), never said as a price "kept".
    const outcome = r.outcome;
    if (outcome === "already_current" && !madeCurrentAt) return { outcome, ...empty };
    const toCarry = outcome === "already_current" ? await this.linesStillToCarry(lines, restaurantId) : lines;
    if (outcome === "already_current" && toCarry.length === 0) return { outcome, ...empty };

    if (!madeCurrentAt) {
      // The menu IS current, and its prices cannot be dated by the choice. Said
      // on every line, never dated by something else.
      const why = "the menu switch did not say when it happened, so no price was dated or carried";
      const wines = lines.filter((l) => !isKitchenItem(l));
      const kitchen = lines.length - wines.length;
      return {
        outcome: "made_current",
        ...empty,
        lines: lines.length,
        priceSync: {
          ...(wines.length ? { failed: wines.length } : {}),
          ...(kitchen ? { kitchen_line: kitchen } : {}),
        },
        failed: wines.map((l) => ({ menuItemId: l.id, name: l.name, error: why })),
      };
    }

    // addToInventory writes each line's house link and price flag back itself.
    // The switch is already committed: a refusal from here on must never
    // reach the page as "nothing changed".
    let priceSync: Map<string, PriceSyncEntry>;
    let inventoryOf: Map<string, string>;
    try {
      ({ priceSync, inventoryMap: inventoryOf } = await this.addToInventory(toCarry, restaurantId, userId, {
        effectiveFrom: madeCurrentAt,
        menuId,
      }, thresholdMin));
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      this.logger.error(`menu ${menuId} is current but its prices were not carried: ${why}`);
      throw new InternalServerErrorException(
        `This menu is now the current one, but its prices did not reach the house (${why}). Open Menus kept and use Finish carrying on the current menu's row; a price set since it was chosen stays.`,
      );
    }

    if (outcome === "already_current") {
      await this.failFalseStale(toCarry, priceSync, inventoryOf, restaurantId, madeCurrentAt);
    }


    const counts: Record<string, number> = {};
    const failed: Array<{ menuItemId: string; name: string; error: string }> = [];
    const held: Array<{
      menuItemId: string;
      name: string;
      kind: "bottle" | "glass";
      lockId: string;
      lockedPrice: number | null;
      lockedBy: string | null;
      lockedAt: string | null;
    }> = [];
    let flagged = 0;
    for (const line of toCarry) {
      const entry = priceSync.get(line.id);
      const outcome = entry?.outcome ?? "not_linked";
      counts[outcome] = (counts[outcome] ?? 0) + 1;
      if (entry?.flag) flagged += 1;
      for (const h of entry?.held ?? []) held.push({ menuItemId: line.id, name: line.name, ...h });
      if (entry?.outcome === "failed" || entry?.flagError) {
        failed.push({ menuItemId: line.id, name: line.name, error: entry.error ?? entry.flagError ?? "" });
      }
    }
    const returned = plan.lines.filter((l) => l.returned).map((l) => ({ menuItemId: l.menuItemId, name: l.name }));
    return {
      outcome,
      ...empty,
      lines: toCarry.length,
      priceSync: counts,
      flagged,
      failed,
      held,
      returned,
    };
  }

  /** The diff of the menus that were current against the lines of the one that is, over every line kind. A failed read throws. */
  private async diffAgainst(restaurantId: string, previousMenuIds: string[], lines: InsertedMenuItem[]): Promise<MenuDiff> {
    const asDiff = (rows: InsertedMenuItem[]) =>
      rows.map((l) => ({ ...l, kind: isKitchenItem(l) ? ("kitchen" as const) : ("drink" as const) }));
    const before: InsertedMenuItem[] = [];
    for (const id of previousMenuIds) {
      before.push(...((await this.readLines(id, restaurantId)) as unknown as InsertedMenuItem[]));
    }
    return menuDiff(asDiff(before), asDiff(lines));
  }

  /**
   * What the current menu changed from the one it replaced (r111 menu-g5): the
   * menus its choice retired carry its own `made_current_at` as `retired_at`.
   * `diff` is null when this menu is not the current one or replaced none;
   * a failed read throws, so the page says so and never shows an empty list.
   */
  async changesFor(restaurantId: string, menuId: string): Promise<{ since: string | null; diff: MenuDiff | null }> {
    const row = await this.readVersionRow(restaurantId, menuId);
    const since = row.made_current_at ?? null;
    if (row.status !== "active" || !since) return { since, diff: null };
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("status", "archived")
      .eq("retired_at", since);
    if (error) {
      throw new InternalServerErrorException(`What this menu changed could not be read just now. Try again (${error.message}).`);
    }
    const previous = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (previous.length === 0) return { since, diff: null };
    const lines = (await this.readLines(menuId, restaurantId)) as unknown as InsertedMenuItem[];
    return { since, diff: await this.diffAgainst(restaurantId, previous, lines) };
  }

  /**
   * One bell row for every active member of the house, staff included, when a
   * menu becomes current (r111 menu-g5). Only the call that WON the status flip
   * calls this (the caller checks `made_current`), and the group key is the new
   * menu's id AND the moment of its choice, so a repeat of the same choice
   * writes nothing even if it did, while an archived menu chosen AGAIN (A, B,
   * then A: every price moves back) is a new switch and tells the house again. The people are the
   * JWT house's own members, read here and intersected again by the funnel;
   * the words are counts from `menuDiff` over every line kind. A house's first
   * menu has nothing to change from and tells no one. Never rejects: a bell
   * that cannot be written is logged and the make-current answer is unchanged.
   */
  private async tellMenuChanged(
    restaurantId: string,
    menuId: string,
    previousMenuIds: string[],
    lines: InsertedMenuItem[],
    madeCurrentAt: string | null,
  ): Promise<void> {
    if (!this.notifications || previousMenuIds.length === 0) return;
    try {
      let diff: MenuDiff | null = null;
      try {
        diff = await this.diffAgainst(restaurantId, previousMenuIds, lines);
      } catch (err) {
        // Said in the bell's own words, never counts from a half read.
        this.logger.error(`Menu ${menuId} is current, but the menu it replaced could not be read: ${(err as Error)?.message ?? err}`);
      }
      const people = await this.dbService.getRestaurantMemberIdsOrThrow(restaurantId);
      if (people.length === 0) return;
      const { inserted } = await this.notifications.persistForRestaurant(
        restaurantId,
        {
          type: "menu_changed",
          title: MENU_CHANGED_TITLE,
          message: menuChangedBody(diff),
          priority: "medium",
          actionUrl: "/menu",
          actionLabel: "Open the Menu page",
          metadata: { menuId },
          groupKey: `menu_changed:${menuId}:${madeCurrentAt ?? new Date().toISOString()}`,
        },
        { onlyUserIds: people, dedupeWithinMinutes: 60 * 24 * 365 },
      );
      if (inserted === 0) this.logger.warn(`Menu ${menuId} is current, but no one was told (nothing was written).`);
    } catch (err) {
      this.logger.error(`Menu ${menuId} is current, but the house could not be told: ${(err as Error)?.message ?? err}`);
    }
  }

  /**
   * The re-carry of a current menu: a "stale" answer is true only for a price
   * someone set after the choice. The writer checks staleness against the
   * wine's ONE open price version, which covers both kinds, so a manager's
   * glass edit also answers the uncarried bottle "stale" -- and the page would
   * say the house "kept a price someone set after this menu was chosen" for a
   * bottle nobody touched. A named kind whose house price is still the one in
   * effect at the choice is sent to failed, in words; a read that fails is said.
   * (A per-kind check inside the writer is a migration on the lock-holding
   * function and is its own decision.)
   */
  private async failFalseStale(
    lines: InsertedMenuItem[],
    priceSync: Map<string, PriceSyncEntry>,
    inventoryOf: Map<string, string>,
    restaurantId: string,
    madeCurrentAt: string,
  ): Promise<void> {
    const stale = lines.filter((l) => priceSync.get(l.id)?.outcome === "stale" && inventoryOf.get(l.id));
    if (stale.length === 0) return;
    const at = Date.parse(madeCurrentAt);
    const ids = [...new Set(stale.map((l) => inventoryOf.get(l.id)!))];
    type Version = { inventory_id: string; bottle_price: number | string | null; glass_price: number | string | null; effective_from: string; effective_to: string | null };
    const history = new Map<string, Version[]>();
    let readError: string | null = null;
    for (let i = 0; i < ids.length && readError === null; i += WINE_ID_CHUNK) {
      const { data, error } = await this.dbService.supabase
        .from("menu_price_versions")
        .select("inventory_id, bottle_price, glass_price, effective_from, effective_to")
        .eq("restaurant_id", restaurantId)
        .in("inventory_id", ids.slice(i, i + WINE_ID_CHUNK))
        .or(`effective_to.is.null,effective_to.gt.${madeCurrentAt}`);
      if (error) readError = error.message;
      else for (const v of (data ?? []) as Version[]) history.set(String(v.inventory_id), [...(history.get(String(v.inventory_id)) ?? []), v]);
    }
    const same = (a: unknown, b: unknown) => (a == null || b == null ? a == b : Number(a) === Number(b));
    for (const line of stale) {
      const entry = priceSync.get(line.id)!;
      const fail = (error: string) => priceSync.set(line.id, { ...entry, outcome: "failed", error });
      if (readError !== null) {
        fail(`a price of this wine was set after this menu was chosen, and whether it was this price could not be read (${readError}), so nothing is said about it. Choose the menu again to carry it.`);
        continue;
      }
      const rows = history.get(inventoryOf.get(line.id)!) ?? [];
      const open = rows.find((v) => v.effective_to === null);
      const before = rows.find((v) => v.effective_to !== null && Date.parse(v.effective_from) <= at && Date.parse(v.effective_to) > at);
      if (!open || !before) continue; // nothing to compare: the writer's answer stands
      const blocked = (
        [
          ["bottle", line.bottle_price, open.bottle_price, before.bottle_price],
          ["glass", line.by_glass_price, open.glass_price, before.glass_price],
        ] as const
      ).filter(([, menu, house, pre]) => menu != null && !same(menu, house) && same(house, pre));
      if (blocked.length === 0) continue;
      fail(
        `the ${blocked.map(([k]) => k).join(" and ")} price from this menu was not written: another price of this wine was changed after this menu was chosen, which blocks this one too. The house still has its earlier ${blocked.map(([k]) => k).join(" and ")} price; set it on Inventory.`,
      );
    }
  }

  /**
   * The lines of a menu already current whose carry did not finish: a linked
   * line, priced, whose house row is missing or whose price differs from the
   * menu's by 0.005 or more (the plan's own rule). One read for the house's
   * rows, never one per line.
   */
  private async linesStillToCarry(lines: InsertedMenuItem[], restaurantId: string): Promise<InsertedMenuItem[]> {
    const linked = lines.filter((l) => l.wine_library_id);
    if (linked.length === 0) return [];
    const ids = [...new Set(linked.map((l) => l.wine_library_id as string))];
    const house = new Map<string, { bottle: number | null; glass: number | null }>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await this.dbService.supabase
        .from("restaurant_inventory")
        .select("master_wine_id, menu_price_current, menu_price_glass")
        .eq("restaurant_id", restaurantId)
        .in("master_wine_id", ids.slice(i, i + 200));
      if (error) {
        throw new InternalServerErrorException(
          `The house's prices could not be read just now, so the carry was not finished. Try again (${error.message}).`,
        );
      }
      for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
        house.set(String(row.master_wine_id), { bottle: n(row.menu_price_current), glass: n(row.menu_price_glass) });
      }
    }
    const differs = (menu: unknown, houseVal: number | null) => {
      if (menu === null || menu === undefined || menu === "") return false;
      const m = Number(menu);
      return Number.isFinite(m) && (houseVal === null || Math.abs(m - houseVal) >= 0.005);
    };
    return linked.filter((l) => {
      const h = house.get(String(l.wine_library_id));
      // A line never linked to its house row is unfinished even when its price
      // already matches: the backfill runs after the price loop, so a cut-off
      // carry leaves lines with the price and no link (r102 menu-func-2).
      return !h || !l.inventory_item_id || differs(l.bottle_price, h.bottle) || differs(l.by_glass_price, h.glass);
    });
  }

  /**
   * Takes a failed read off the kept list (r105 menu-6, F3: a read that failed
   * had no way out and sat on the list for good). RETIRED, never deleted: the
   * row is archived with who and when, so the file and the failure stay on
   * record; the list leaves it out because it was never current. Only a read
   * whose state is `failed` can go; a read that is under way, finished or
   * current is not touched (409, nothing changed). The role is the caller's
   * (owner or manager); the house comes from the token, so another house's
   * menu id is a 404.
   */
  /**
   * r108 menu-g9: the current menu's prices moved by a percent, into a new
   * draft (menu-reprice.ts). Nothing on the current menu is written.
   */
  async repriceMenu(
    restaurantId: string,
    menuId: string,
    userId: string,
    dto: { percent: number; roundTo: number; sections?: string[] | null },
  ): Promise<RepriceReply> {
    return repriceIntoDraft(
      this.dbService.supabase,
      { restaurantId, menuId, userId, percent: dto.percent, roundTo: dto.roundTo, sections: dto.sections ?? null },
      this.logger,
    );
  }

  /**
   * r109 menu-g5, "Edit as a new draft": the current menu copied as it is into
   * a new draft named '<name>, draft of <house day>' (menu-copy.ts). The house
   * adds, corrects or leaves out lines there and makes it current through the
   * existing plan; nothing on the current menu is written. The draft's read
   * moment is the copy, so a price a person sets after it is listed first in
   * the draft's plan (setByAPersonAfter).
   */
  async copyMenuIntoDraft(
    restaurantId: string,
    menuId: string,
    userId: string,
  ): Promise<{ menuId: string; name: string; lines: number; copiedAt: string; timezone: string | null }> {
    const { timezone } = await this.houseZone(restaurantId);
    const day = houseDayWords(new Date(), timezone);
    const made = await copyIntoDraft(
      this.dbService.supabase,
      {
        restaurantId,
        menuId,
        userId,
        name: (current) => `${current ?? "The current menu"}, draft of ${day}`,
        notCurrent: "Only the current menu can be copied into a new draft. Nothing was made.",
      },
      (line) => line,
      this.logger,
    );
    // The house's zone rides along so the page says the copy moment on the house's clock.
    return { ...made, timezone };
  }

  /**
   * r113 menu-g2: the ticked lines' till prices put into a NEW draft
   * (till-price-draft.ts). The till is read again here (cached 10 minutes,
   * the same read the page's sentences came from); no price is taken from the
   * caller. Nothing on the current menu or the house is written.
   */
  async tillPricesIntoDraft(restaurantId: string, userId: string, dto: { menuId: string; lineIds: string[]; deviceZone?: string | null }): Promise<TillDraftReply> {
    const till = await this.tillPrices(restaurantId);
    const reads = this.tillCache.get(restaurantId)?.value ?? null;
    const exponent = till.exponent;
    const probe =
      reads && exponent !== null
        ? (lines: Parameters<typeof compareTillPrices>[0]["lines"]) => compareTillPrices({ house: restaurantId, lines, checks: reads.checks, mappings: reads.mappings, exponent })
        : null;
    const { timezone } = await this.houseZone(restaurantId);
    return tillPricesIntoDraft(
      this.dbService.supabase,
      { restaurantId, userId, menuId: dto.menuId, lineIds: dto.lineIds, till, probe, timezone, deviceZone: dto.deviceZone ?? null },
      this.logger,
    );
  }

  /**
   * r111 menu-g4: chosen sections of the current menu replaced by a kept
   * read's lines, as a NEW draft (menu-replace-sections.ts). Nothing existing
   * is written; the draft is made current through its plan.
   */
  async replaceSectionsIntoDraft(restaurantId: string, draftMenuId: string, userId: string, sections: readonly unknown[]) {
    return replaceSections(this.dbService.supabase, { restaurantId, draftMenuId, userId, sections }, this.logger);
  }

  async removeFailedRead(restaurantId: string, menuId: string, userId: string): Promise<{ menuId: string; removed: true }> {
    const row = await this.readVersionRow(restaurantId, menuId);
    // Already taken off (by another device a moment ago): the outcome the caller wanted is true, so say so.
    if (isRemovedFailedRead(row)) return { menuId, removed: true };
    if ((row.read_state as string | undefined) !== "failed") {
      throw new ConflictException("Only a read that failed can be taken off the list. This menu is not a failed read; nothing was changed.");
    }
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .update({ status: "archived", retired_at: new Date().toISOString(), retired_by: userId })
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .eq("read_state", "failed")
      .eq("status", "draft")
      .select("id");
    if (error) throw new InternalServerErrorException(`The failed read was not taken off the list: ${error.message}. Nothing was changed.`);
    if (!data || data.length === 0) {
      // The update matched nothing: either another device took it off first (then it is gone, so say so)
      // or the read changed state (then it was not taken off, and the 409 is true).
      if (isRemovedFailedRead(await this.readVersionRow(restaurantId, menuId))) return { menuId, removed: true };
      throw new ConflictException("This read is no longer a failed draft, so it was not taken off the list. Nothing was changed.");
    }
    return { menuId, removed: true };
  }

  /**
   * Brings a failed read taken off the list back (r107 menu-4, DD-r106-16). The
   * undo of `removeFailedRead`: only a read that was taken off (archived, a failed
   * read, never current) returns, as the failed draft it was; who retired it and
   * when are cleared. Anything else is a 409 and nothing is changed; another
   * house's menu is a 404.
   */
  async restoreFailedRead(restaurantId: string, menuId: string): Promise<{ menuId: string; restored: true }> {
    const row = await this.readVersionRow(restaurantId, menuId);
    if (!isRemovedFailedRead(row)) {
      throw new ConflictException("This read is not one that was taken off the list, so there is nothing to put back. Nothing was changed.");
    }
    const { data, error } = await this.dbService.supabase
      .from("restaurant_menus")
      .update({ status: "draft", retired_at: null, retired_by: null })
      .eq("id", menuId)
      .eq("restaurant_id", restaurantId)
      .eq("read_state", "failed")
      .eq("status", "archived")
      .select("id");
    if (error) throw new InternalServerErrorException(`The read was not put back on the list: ${error.message}. Nothing was changed.`);
    if (!data || data.length === 0) {
      throw new ConflictException("This read is no longer off the list, so nothing was put back. Nothing was changed.");
    }
    return { menuId, restored: true };
  }

  /**
   * Runs a read of a menu's row with the full list (`full` true); if only
   * `read_warnings` is missing, reads again without it (`full` false). The
   * caller names both lists at its `.select(...)`, so the read-columns guard
   * checks both (scripts/check_read_columns_exist.py, ADR 0074).
   */
  private async withVersionColumns<T extends { error: any }>(run: (full: boolean) => PromiseLike<T>): Promise<T> {
    const first = await run(true);
    if (!first.error || !lacksReadWarnings(first.error)) return first;
    this.logger.warn(`restaurant_menus lacks read_warnings or source_url; reading the menus without them: ${first.error.message}`);
    return run(false);
  }

  private async readVersionRow(restaurantId: string, menuId: string): Promise<Record<string, any>> {
    const { data, error } = await this.withVersionColumns((full) =>
      this.dbService.supabase
        .from("restaurant_menus")
        .select(full ? VERSION_SELECT : VERSION_SELECT_WITHOUT_WARNINGS)
        .eq("id", menuId)
        .eq("restaurant_id", restaurantId)
        .maybeSingle(),
    );
    if (error) throw menusUnreadable(error);
    if (!data) throw new NotFoundException("No menu of this restaurant by that id.");
    return data as Record<string, any>;
  }

  /**
   * The lines a kept menu holds now (r104 menu-6, walk F6: a menu whose every
   * line was discarded still said "1 line"; r104 fix: a menu with an ADDED line
   * and no discard said the old count). `lines_extracted` is what the read found
   * and never moves, so every listed menu that has one is counted again: one
   * grouped count per 200 menus (`menu_live_line_counts`, r114 menu-g5: the list
   * is polled every 5 s while a read is young, and paging every live line's id
   * was 16 sequential round trips for a 52-menu house). Code deployed before
   * the migration (PGRST202 / 42883) falls back to the keyset-paged tally; any
   * other failure fails the list in words, never a stale count (ADR 0020).
   */
  private async liveLineCounts(restaurantId: string, rows: Array<Record<string, any>>): Promise<Map<string, number>> {
    const ids = rows.filter((r) => Number(r.lines_extracted) > 0).map((r) => String(r.id));
    const out = new Map<string, number>(ids.map((id) => [id, 0]));
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { data, error } = await this.dbService.supabase.rpc("menu_live_line_counts", {
        p_restaurant_id: restaurantId,
        p_menu_ids: chunk,
      });
      if (error && LIVE_COUNTS_NOT_DEPLOYED.has(String((error as { code?: string }).code ?? ""))) {
        await this.liveLineCountsPaged(restaurantId, ids.slice(i), out);
        return out;
      }
      if (error) throw menusUnreadable(error);
      for (const r of (data ?? []) as Array<{ menu_id: string; live: number | string }>) {
        out.set(String(r.menu_id), Number(r.live));
      }
    }
    return out;
  }

  /** The tally before `menu_live_line_counts` existed: every live line's menu_id, keyset-paged. */
  private async liveLineCountsPaged(restaurantId: string, ids: string[], out: Map<string, number>): Promise<void> {
    for (let i = 0; i < ids.length; i += 200) {
      let after: string | null = null;
      for (;;) {
        let q = this.dbService.supabase
          .from("menu_items")
          .select("id, menu_id")
          .eq("restaurant_id", restaurantId)
          .neq("status", "discarded")
          .in("menu_id", ids.slice(i, i + 200));
        if (after) q = q.gt("id", after);
        const { data, error } = await q.order("id", { ascending: true }).limit(PAGE_ROWS);
        if (error) throw menusUnreadable(error);
        const page = (data ?? []) as Array<Record<string, any>>;
        for (const l of page) out.set(String(l.menu_id), (out.get(String(l.menu_id)) ?? 0) + 1);
        if (page.length < PAGE_ROWS) break;
        after = String(page[page.length - 1].id);
      }
    }
  }

  private toVersion(r: Record<string, any>, names: Map<string, string | null>, live?: Map<string, number>): MenuVersion {
    const who = (id: string | null | undefined) => (id ? { userId: id, name: names.get(id) ?? null } : null);
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    return {
      menuId: r.id,
      name: r.name ?? null,
      status: r.status,
      current: r.status === "active",
      cadence: r.cadence ?? null,
      menuDate:
        r.menu_date && r.menu_date_precision === "month"
          ? String(r.menu_date).slice(0, 7)
          : (r.menu_date ?? null),
      menuDatePrecision: r.menu_date_precision ?? null,
      sourceMethod: r.source_method ?? null,
      source: {
        kept: !!r.source_path,
        mime: r.source_mime ?? null,
        bytes: num(r.source_bytes),
        failure: r.source_failure ?? null,
      },
      linesExtracted: live?.has(String(r.id)) ? (live.get(String(r.id)) as number) : num(r.lines_extracted),
      readWarnings: Array.isArray(r.read_warnings) ? r.read_warnings.filter((w: unknown) => w && typeof w === "object") : null,
      readState: (r.read_state as MenuReadState | undefined) ?? "done",
      readFailure: r.read_failure ?? null,
      extractedAt: r.extracted_at ?? null,
      extractedBy: who(r.extracted_by),
      madeCurrentAt: r.made_current_at ?? null,
      madeCurrentBy: who(r.made_current_by),
      retiredAt: r.retired_at ?? null,
      retiredBy: who(r.retired_by),
      createdAt: r.created_at ?? null,
      sourceHost: sourceHostOf(r.source_url),
    };
  }

  /**
   * `public.users.user_id` -> name. A failed lookup is RETURNED with its reason
   * (ADR 0193 round 3, L25: it used to be logged and dropped, so "read by X"
   * vanished without a word), never raw ids shown as names.
   */
  /** r112 menu-g2: the house's money for a read line's options; a failed read keeps labels only (null). */
  private async houseMoneyOf(restaurantId: string): Promise<string | null> {
    const { data, error } = await this.dbService.supabase.from("restaurants").select("currency").eq("id", restaurantId).maybeSingle();
    if (error) {
      this.logger.warn(`The house's money could not be read for printed options: ${error.message}`);
      return null;
    }
    return moneyOfMark((data as { currency?: unknown } | null)?.currency);
  }

  /** The house's zone for its menu dates (houseZoneOf); a failed read is said, never a default. */
  private async houseZone(restaurantId: string): Promise<{ timezone: string | null; timezoneReason: string | null }> {
    const { data, error } = await this.dbService.supabase
      .from("restaurants")
      .select("timezone")
      .eq("id", restaurantId)
      .maybeSingle();
    if (error) this.logger.warn(`The house's time zone could not be read: ${error.message}`);
    return houseZoneOf((data as { timezone?: unknown } | null)?.timezone, error ? error.message : null);
  }

  private async namesOf(
    ids: Array<string | null | undefined>,
  ): Promise<{ names: Map<string, string | null>; error: string | null }> {
    const { people, error } = await readPeople(this.dbService.supabase, ids);
    const names = new Map<string, string | null>();
    for (const [id, p] of people) names.set(id, p.name);
    if (error) this.logger.warn(`The people behind this house's menus could not be named: ${error}`);
    return { names, error };
  }

  // ── Shared pipeline: resolve against the library, insert, seed inventory ──

  private async resolveAndPersistItems(
    items: WineExtractItem[],
    restaurantId: string,
    menuId: string,
    userId: string,
    method: "scan" | "csv" | "manual",
    // Whether `menuId` is the house's CURRENT menu. Only a current menu's
    // lines seed the house's inventory and set its prices (ADR 0193, menu
    // versions); a kept menu's lines wait for `makeCurrent`.
    current: boolean,
    // r108 menu-g14: the place of the first of these lines on its menu. A read
    // starts at 0 (the parse index); a typed add starts after the menu's last.
    firstLineNo: number | null = 0,
  ): Promise<MenuImportReviewItem[]> {
    if (items.length === 0) return [];

    // The house's par is read before ANY write (library rows, menu_items): it
    // is the one read on the add path that can refuse, and a refusal that
    // says "nothing was added" must be true (r102 review).
    const thresholdMin = current ? await this.getDefaultThresholdMin(restaurantId) : undefined;

    // Resolve every item against master_wine_library BEFORE inserting
    // menu_items — wine_library_id and restaurant_inventory.master_wine_id
    // are both FK targets and must point at a real row, not be populated
    // asynchronously after the fact.
    //
    // One batched call, not one per wine. This used to be a bounded-concurrency
    // loop of individual lookups; against the pooler each round trip is
    // ~320-380ms and almost none of that is query time. Measured on a real
    // 182-wine extraction scaled to RL Restaurant's 485 wines, batching took
    // 183.12s down to 0.91s.
    //
    // A whole-batch failure is fatal here on purpose. Per-wine failures were
    // caught as non-fatal and turned into masterWineId: null, which is how an
    // import could report success while linking nothing; if the single call
    // covering every wine fails, the import genuinely cannot proceed and should
    // say so rather than write a menu of unlinked items.
    //
    // A KITCHEN LINE NEVER REACHES THE LIBRARY (menu walk 2026-11-11). The
    // resolver makes a provisional library row for every line it cannot match,
    // so "Tiramisu 9" under Desserts became a wine in the shared library at
    // import, whether or not its menu was ever chosen. A dish is not a wine:
    // it is decided here with the same test the page and the carry use
    // (menu-line-view.ts isKitchenLine), kept on the menu unlinked, and never
    // sent to the resolver. No library row, so no submission either.
    // An item that says it is a kitchen line (a read dish, r110 menu-g1) is
    // one, whatever its section is called, as isKitchenItem honours it.
    const kitchen = items.map((item) =>
      item.kitchen_line === true ||
      isKitchenLine(item.category, item.raw_text, item as unknown as Record<string, unknown>),
    );
    //
    // THE HOUSE'S OWN GOODS COME FIRST (r21 walk, D1). A drink line that names
    // exactly one good the house already carries (house-good-match.ts: name,
    // kind, vintage and size where stated) is linked to that good and never
    // sent to the library, so it makes no library row and no second inventory
    // row. Its library wine, if the good names one, comes with it. A line two
    // goods fit goes the old way and says which. A failed read of the house's
    // goods is fatal, like the library call below: taking it for "the house
    // carries nothing" is exactly how the copies were made.
    const house = await matchHouseGoods(
      this.dbService.supabase,
      restaurantId,
      items.map((item, idx) => (kitchen[idx] ? null : item)),
    ).catch((err: Error) => {
      this.logger.error(`Menu import: ${err.message}`);
      throw new Error(`Menu import failed: ${err.message}`);
    });
    const drinks = items.filter((_, idx) => !kitchen[idx] && house[idx].outcome !== "one");
    let resolved: ResolvedItem[];
    try {
      const drinkResults = drinks.length === 0 ? [] : await this.wineSubmissions.resolveLibraryWinesBatch(
        drinks.map((item) => ({
          name: item.name,
          producer: item.producer,
          vintage: item.vintage,
          region: item.region,
          grapeVariety: item.grape_variety,
          // Not a matching field — the resolver keeps it out of every
          // signature hash. It is carried so the library row this creates
          // arrives with something for wine_classify_beverage_kind() to read,
          // which is what makes a beer line on an uploaded menu come back as
          // beverage_kind='beer' instead of 'unknown' and light the Beer
          // register (cellar/cellar-registers.ts, registerForKind).
          menuCategory: item.category,
        })),
        // A menu prints "House White" and "Red — by the glass" as often as it
        // prints a producer. Those lines are this venue's own wines and never
        // join the shared library (ADR 0130), so the resolver has to know
        // whose menu this is.
        restaurantId,
      );
      // Back onto every line, in the menu's order: a kitchen line is unlinked,
      // and a line that named the house's good takes that good.
      let next = 0;
      resolved = items.map((item, idx) => {
        const h = house[idx];
        if (!kitchen[idx] && h.outcome === "one") {
          return {
            item,
            masterWineId: h.good.master_wine_id ?? null,
            matched: true,
            libraryTier: null,
            confidence: null,
            houseItemId: h.good.id,
          };
        }
        const r = kitchen[idx] ? undefined : drinkResults[next++];
        return {
          item,
          masterWineId: r?.masterWineId ?? null,
          matched: r?.matched ?? false,
          libraryTier: r?.libraryTier ?? null,
          confidence: r?.confidence ?? null,
          ...(h.outcome === "many"
            ? {
                houseCandidates: h.goods.map((g) => ({
                  inventoryItemId: g.id,
                  name: g.display_name ?? g.wine_name ?? "",
                  kind: g.kind ?? null,
                })),
              }
            : {}),
        };
      });
    } catch (err) {
      this.logger.error(`Library resolution failed for menu: ${err.message}`);
      throw new Error(
        `Menu import failed during library resolution: ${err.message}`,
      );
    }

    // Unlinked items are the ones a manager has to fix by hand, so say how
    // many there are rather than leaving it to be discovered in the UI.
    // A kitchen line is unlinked on purpose and is not counted; nor is a line
    // linked to the house's own good, library wine or not.
    const unlinked = resolved.filter((r, idx) => !r.masterWineId && !r.houseItemId && !kitchen[idx]).length;
    if (unlinked > 0) {
      this.logger.error(
        `Menu import: ${unlinked}/${drinks.length} drink line(s) could not be ` +
          `linked to the wine library and will have no inventory row`,
      );
    }
    for (const r of resolved) {
      if (r.houseCandidates) {
        this.logger.warn(
          `Menu import: "${r.item.name}" fits ${r.houseCandidates.length} of the house's goods ` +
            `(${r.houseCandidates.map((c) => `${c.name} [${c.kind ?? "no kind"}] ${c.inventoryItemId}`).join("; ")}); ` +
            `none was guessed, so it went to the library`,
        );
      }
    }

    // r112 menu-g2: the house's money, read once and only when a read line prints options.
    const houseMoney =
      method === "scan" && items.some((i) => Array.isArray(i.options) && i.options.length > 0)
        ? await this.houseMoneyOf(restaurantId)
        : null;
    const menuItemRows = resolved.map(({ item, masterWineId, houseItemId }, idx) => ({
      menu_id: menuId,
      restaurant_id: restaurantId,
      name: item.name,
      producer: item.producer ?? null,
      category: item.category ?? null,
      vintage: item.vintage ?? null,
      region: item.region ?? null,
      grape_variety: item.grape_variety ?? null,
      by_glass_price: item.by_glass_price ?? null,
      bottle_price: item.bottle_price ?? null,
      raw_extracted_text: item.raw_text ?? null,
      line_no: firstLineNo === null ? null : firstLineNo + idx,
      // r108 menu-g10: a mark is stored only when it is on the line's raw text.
      description: keepDescription(item.description),
      printed_marks: keepPrintedMarks(item.printed_marks, item.raw_text),
      // r109 menu-g3: every size the line prints, beside it; never a house price.
      printed_sizes: keepPrintedSizes(item.sizes, item.raw_text).sizes,
      // r110 menu-g4: the page of the kept file; a CSV or typed line has none.
      printed_page: item.printed_page ?? null,
      // r111 menu-g3: only a read prints a second name; CSV and typed lines keep none.
      printed_name_alt: method === "scan" ? keepNameAlt(item.name, item.name_alt) : null,
      // r112 menu-g2: only a read prints options. r113: a delta is kept only in the house's money
      // (a line printed in another money, or a house whose money is unknown, keeps labels only),
      // so every reader can say it in the house's money.
      printed_options:
        method === "scan"
          ? keepPrintedOptions(item.options, item.raw_text, (moneyOfMark(item.currency) ?? houseMoney) === houseMoney ? houseMoney : null, item.sizes)
          : null,
      wine_library_id: masterWineId,
      ...(houseItemId ? { inventory_item_id: houseItemId } : {}),
      source: method,
      status:
        method === "manual" && idx >= FREE_TIER_MANUAL_LIMIT
          ? "flagged"
          : "approved",
      review_notes:
        method === "manual" && idx >= FREE_TIER_MANUAL_LIMIT
          ? "Free tier: exceeds 25 item limit"
          : null,
    }));

    const { data, error: menuItemsErr } = await this.dbService.supabase
      .from("menu_items")
      .insert(menuItemRows)
      .select(
        "id, wine_library_id, inventory_item_id, name, by_glass_price, bottle_price, created_at, producer, vintage, region, grape_variety, category, raw_extracted_text",
      );

    if (menuItemsErr) {
      this.logger.error(`Failed to insert menu_items: ${menuItemsErr.message}`);
      throw new Error(`menu_items insert failed: ${menuItemsErr.message}`);
    }

    // A single bulk INSERT ... RETURNING preserves VALUES-clause order in
    // practice (no ON CONFLICT / trigger reordering here), so index-aligned
    // zipping with `resolved` is safe and avoids an N+1 re-fetch.
    const insertedMenuItems: InsertedMenuItem[] = data ?? [];

    // Seed restaurant_inventory (awaited — previously fire-and-forget into a
    // table named "inventory" that does not exist in this schema) -- only for
    // the CURRENT menu. A kept menu's lines stay out of the house's inventory
    // and prices until an owner or manager makes it current.
    // A line added to the CURRENT menu is dated now (the writer's default)
    // and names its menu (ADR 0193 round 3, L11).
    const { inventoryMap, priceSync } = current
      ? await this.addToInventory(insertedMenuItems, restaurantId, userId, { effectiveFrom: null, menuId }, thresholdMin)
      : {
          inventoryMap: Object.assign(new Map<string, string>(), {
            created: new Set<string>(),
          }),
          priceSync: new Map<string, PriceSyncEntry>(
            insertedMenuItems.map((m) => [
              m.id,
              { outcome: "not_current", error: null, flag: null, flagNote: null, held: [] },
            ]),
          ),
        };
    // (addToInventory wrote each carried line's house link back itself.)

    // Provenance trail for governance (awaited, non-fatal on failure so a
    // submissions-table hiccup never blocks the manager's own inventory).
    let submissionMap = new Map<string, string>();
    try {
      submissionMap = await this.submitToWineLibrary(
        resolved,
        insertedMenuItems,
        restaurantId,
        userId,
      );
      await this.writeBackLines(
        restaurantId,
        [...submissionMap.entries()].map(([id, submissionId]) => ({ id, submission_id: submissionId })),
      );
    } catch (err) {
      this.logger.warn(
        `wine library submission failed (non-fatal): ${err.message}`,
      );
    }

    return resolved.map((r, idx) => {
      const menuItem = insertedMenuItems[idx];
      return {
        menuItemId: menuItem?.id,
        inventoryItemId: menuItem
          ? (inventoryMap.get(menuItem.id) ?? r.houseItemId ?? null)
          : null,
        inventoryCreated: menuItem
          ? inventoryMap.created.has(menuItem.id)
          : false,
        submissionId: menuItem
          ? (submissionMap.get(menuItem.id) ?? null)
          : null,
        name: r.item.name,
        producer: r.item.producer ?? null,
        category: r.item.category ?? null,
        vintage: r.item.vintage ?? null,
        region: r.item.region ?? null,
        grapeVariety: r.item.grape_variety ?? null,
        // The name kept on the row (scan only, keepNameAlt), never the reader's raw field.
        nameAlt: (menuItemRows[idx]?.printed_name_alt as string | null | undefined) ?? null,
        byGlassPrice: r.item.by_glass_price ?? null,
        bottlePrice: r.item.bottle_price ?? null,
        printedSizes: keepPrintedSizes(r.item.sizes, r.item.raw_text).sizes,
        // The options kept on the row, never the reader's raw field.
        printedOptions: (menuItemRows[idx]?.printed_options as PrintedOption[] | null | undefined) ?? null,
        rawText: r.item.raw_text ?? null,
        printedPage: r.item.printed_page ?? null,
        matched: r.matched,
        needsReview: itemNeedsPencil({
          matched: r.matched,
          category: r.item.category,
        }),
        priceSync: menuItem
          ? (priceSync.get(menuItem.id)?.outcome ?? "not_linked")
          : "not_linked",
        priceSyncError: menuItem
          ? (priceSync.get(menuItem.id)?.error ?? null)
          : null,
        priceFlag: menuItem ? (priceSync.get(menuItem.id)?.flag ?? null) : null,
        priceFlagNote: menuItem ? (priceSync.get(menuItem.id)?.flagNote ?? null) : null,
        priceHeld: menuItem ? (priceSync.get(menuItem.id)?.held ?? []) : [],
        ...(r.houseCandidates ? { houseCandidates: r.houseCandidates } : {}),
      };
    });
  }

  private async submitToWineLibrary(
    resolved: ResolvedItem[],
    insertedMenuItems: InsertedMenuItem[],
    restaurantId: string,
    userId: string,
  ): Promise<Map<string, string>> {
    const rows: Record<string, unknown>[] = [];
    const correspondingMenuItemIds: string[] = [];

    resolved.forEach((r, idx) => {
      // A line that named the house's own good never went to the library.
      if (!r.masterWineId || r.houseItemId) return;
      const menuItem = insertedMenuItems[idx];
      if (!menuItem) return;

      rows.push({
        restaurant_id: restaurantId,
        submitted_by: userId,
        status: r.matched ? "merged" : "pending_review",
        decision_reason: r.matched ? "library_match" : "provisional_created",
        matched_master_id: r.masterWineId,
        payload: r.item,
        normalized_fields: {
          // Was `name.toLowerCase().trim()`, a third normalizer writing the
          // same field name as the library's normalized_name but folding
          // nothing — so "Château Margaux" stayed "château margaux" here and
          // was "chateau margaux" everywhere else.
          normalized_name: this.wineSubmissions.normalizeText(r.item.name),
          normalized_producer: this.wineSubmissions.normalizeText(
            r.item.producer,
          ),
          producer: r.item.producer ?? null,
          vintage: r.item.vintage ?? null,
          region: r.item.region ?? null,
          grape_variety: r.item.grape_variety ?? null,
        },
      });
      correspondingMenuItemIds.push(menuItem.id);
    });

    const menuItemToSubmission = new Map<string, string>();
    if (rows.length === 0) return menuItemToSubmission;

    const { data, error } = await this.dbService.supabase
      .from("master_wine_library_submissions")
      .insert(rows)
      .select("id");

    if (error) throw new Error(error.message);

    (data ?? []).forEach((row, i) => {
      const menuItemId = correspondingMenuItemIds[i];
      if (menuItemId) menuItemToSubmission.set(menuItemId, row.id);
    });

    return menuItemToSubmission;
  }

  /**
   * Seeds restaurant_inventory for every menu item that resolved to a
   * master_wine_library row. Returns a menuItemId → restaurant_inventory.id
   * map so the caller can backfill menu_items.inventory_item_id.
   *
   * THE MENU'S PRICES REACH THE HOUSE (ADR 0193, founder 2026-09-21: "it
   * could be changed every time a menu is updated"). This used to insert the
   * row with no price at all -- the scanned line's by_glass_price /
   * bottle_price sat on `item` and were dropped -- and an existing row was
   * never touched by a re-scan. Now every linked line with a price writes it
   * through set_house_menu_price as change_source 'import', DATED BY THE
   * CHOICE of the menu (`dating.effectiveFrom`, ADR 0193 round 3, L11; it had
   * been the line's own `created_at`, which backdated history and stopped an
   * older menu chosen again from bringing its prices back) and naming the
   * menu. A kind a price lock holds is not written and is named (L4, L5). A
   * line that states no price leaves the house's price alone -- a scan that
   * missed the glass column is not a decision to clear it.
   */
  private async addToInventory(
    menuItems: InsertedMenuItem[],
    restaurantId: string,
    userId: string,
    dating: CarryDating,
    // The house par, read by the caller BEFORE its first write. Absent only
    // for a caller that has not written anything yet.
    knownThresholdMin?: number,
  ): Promise<{
    inventoryMap: Map<string, string> & { created: Set<string> };
    priceSync: Map<string, PriceSyncEntry>;
  }> {
    const result = Object.assign(new Map<string, string>(), {
      created: new Set<string>(),
    });
    const priceSync = new Map<string, PriceSyncEntry>();
    // A kitchen line is never carried: no inventory row, no price, no stock.
    // Said on the line, never dropped (ADR 0193 round 3, L15).
    for (const i of menuItems) {
      if (isKitchenItem(i)) {
        priceSync.set(i.id, { outcome: "kitchen_line", error: null, flag: null, flagNote: null, held: [] });
      }
    }
    // A line is carried by its library wine, or -- when it names none -- by the
    // house's own good it was linked to (a house gin whose row names no wine).
    const validItems = menuItems.filter((i) => (i.wine_library_id || i.inventory_item_id) && !isKitchenItem(i));
    if (validItems.length === 0) return { inventoryMap: result, priceSync };
    const keyOf = (i: InsertedMenuItem): string =>
      i.wine_library_id ? String(i.wine_library_id) : `good:${String(i.inventory_item_id)}`;

    const client = this.dbService.supabase;
    const thresholdMin = knownThresholdMin ?? (await this.getDefaultThresholdMin(restaurantId));
    // BATCHED (menu proposal 2e, M15). This was one read, maybe one insert,
    // one flag write and one link write PER LINE -- about a third of a second
    // each against the pooler, so minutes for a long list. Now: the house's
    // rows read in chunks, one insert for the wines it lacks, and one write-back
    // for every line's link and flag. The price stays one set_house_menu_price
    // call per priced line: it is the writer that holds the locks (L4, L27).


    // 1. The house's own row for every wine on these lines. A chunk that cannot
    //    be read fails its lines, said on each, never taken for "no row".
    const wineIds = [...new Set(validItems.filter((i) => i.wine_library_id).map((i) => String(i.wine_library_id)))];
    type HouseRow = { id: string; master_wine_id: string | null; kind?: string | null; menu_price_current: number | string | null; menu_price_glass: number | string | null };
    const existingByWine = new Map<string, HouseRow>();
    const readFailed = new Map<string, string>();
    const HOUSE_ROW = "id, master_wine_id, kind, menu_price_current, menu_price_glass";
    for (let at = 0; at < wineIds.length; at += WINE_ID_CHUNK) {
      const chunk = wineIds.slice(at, at + WINE_ID_CHUNK);
      const { data, error } = await client
        .from("restaurant_inventory")
        .select(HOUSE_ROW)
        .eq("restaurant_id", restaurantId)
        .in("master_wine_id", chunk);
      if (error) {
        for (const w of chunk) readFailed.set(w, error.message);
        continue;
      }
      // One row per house and wine (the UNIQUE), so a chunk never nears the 1000-row cap.
      for (const r of (data ?? []) as HouseRow[]) existingByWine.set(String(r.master_wine_id), r);
    }
    // The goods named by their own row, by id and in this house only. A link to
    // a row that is gone is said on its line, never taken for a new wine.
    const goodIds = [...new Set(validItems.filter((i) => !i.wine_library_id).map((i) => String(i.inventory_item_id)))];
    for (let at = 0; at < goodIds.length; at += WINE_ID_CHUNK) {
      const chunk = goodIds.slice(at, at + WINE_ID_CHUNK);
      const { data, error } = await client
        .from("restaurant_inventory")
        .select(HOUSE_ROW)
        .eq("restaurant_id", restaurantId)
        .in("id", chunk);
      if (error) {
        for (const g of chunk) readFailed.set(`good:${g}`, error.message);
        continue;
      }
      for (const r of (data ?? []) as HouseRow[]) existingByWine.set(`good:${String(r.id)}`, r);
    }

    // 2. One insert for every wine the house has no row for, named by its first
    //    line and WITHOUT a price on purpose: the price goes through
    //    set_house_menu_price below, so its version row says 'import' and names
    //    the person, instead of the trigger's "no person named". If the batch is
    //    refused, each wine is tried on its own so one refusal does not fail the rest.
    const firstLine = new Map<string, InsertedMenuItem>();
    for (const i of validItems) if (i.wine_library_id && !firstLine.has(String(i.wine_library_id))) firstLine.set(String(i.wine_library_id), i);
    const missing = wineIds.filter((w) => !readFailed.has(w) && !existingByWine.has(w));
    const createdByWine = new Map<string, string>();
    const createdKind = new Map<string, string | null>();
    const insertFailed = new Map<string, string>();
    if (missing.length > 0) {
      const rowFor = (w: string) => ({
        restaurant_id: restaurantId,
        master_wine_id: w,
        wine_name: firstLine.get(w)!.name,
        threshold_min: thresholdMin,
        is_active: true,
      });
      const { data, error } = await client
        .from("restaurant_inventory")
        .insert(missing.map(rowFor))
        .select("id, master_wine_id, kind");
      if (!error) {
        for (const r of (data ?? []) as Array<{ id: string; master_wine_id: string; kind?: string | null }>) {
          createdByWine.set(String(r.master_wine_id), String(r.id));
          createdKind.set(String(r.master_wine_id), r.kind ?? null);
        }
      } else {
        this.logger.warn(`adding ${missing.length} wine(s) to the house in one go was refused (${error.message}); adding them one by one`);
        for (const w of missing) {
          const { data: one, error: oneErr } = await client.from("restaurant_inventory").insert(rowFor(w)).select("id, kind").single();
          if (oneErr || !one?.id) insertFailed.set(w, oneErr?.message ?? "no row came back");
          else {
            createdByWine.set(w, String(one.id));
            createdKind.set(w, (one as { kind?: string | null }).kind ?? null);
          }
        }
      }
    }

    // 3. Each line's row, then every price through the writer in ONE call per
    //    round (r28 G1). Round r holds the r-th line of each wine, in menu
    //    order: a second line of one wine must see the price the first just
    //    set (what the per-line read used to see), so its round re-reads those
    //    rows first. A plain menu is one round; a wine listed by the glass and
    //    again by the bottle makes two. The price stays set_house_menu_price's,
    //    run inside set_house_menu_prices (L4, L27).
    const carried = new Set<string>();
    const writeBacks: Array<{ id: string; inventory_item_id: string; price_flag: PriceFlag | null; price_flag_note: string | null }> = [];
    const rounds: Array<Array<{ item: InsertedMenuItem; inventoryId: string; kind: string | null }>> = [];
    const roundOf = new Map<string, number>();
    for (const item of validItems) {
      const w = keyOf(item);
      // A failed read is not "no row" (last-call review, 2026-09-21). Read as
      // one, it tried a duplicate INSERT (refused by the house+wine UNIQUE),
      // skipped the line in silence -- counted "not_linked" -- and decided the
      // blank-price flag (founder answer 3) from a price it never saw.
      const readErr = readFailed.get(w);
      if (readErr !== undefined) {
        const message = `the house's own row for this wine could not be read, so neither its price nor a blank-price flag was decided: ${readErr}`;
        this.logger.error(`menu line ${item.id} ("${item.name}"): ${message}`);
        priceSync.set(item.id, { outcome: "failed", error: message, flag: null, flagNote: null, held: [] });
        continue;
      }
      const existing = existingByWine.get(w) ?? null;
      const inventoryId = existing?.id ?? createdByWine.get(w) ?? null;
      if (!inventoryId && !item.wine_library_id) {
        const message = "the house's good this line was linked to is no longer in the house's inventory, so no price was set";
        this.logger.warn(`menu line ${item.id} ("${item.name}"): ${message}`);
        priceSync.set(item.id, { outcome: "failed", error: message, flag: null, flagNote: null, held: [] });
        continue;
      }
      if (!inventoryId) {
        // Still non-fatal for the menu, but said on the line: "not_linked"
        // means the menu matched no wine, never that the house's row failed.
        const why = insertFailed.get(w) ?? "no row came back";
        const message = `the wine could not be added to the house's inventory, so no price was set: ${why}`;
        this.logger.warn(`inventory seeding failed for "${item.name}" (non-fatal): ${why}`);
        priceSync.set(item.id, { outcome: "failed", error: message, flag: null, flagNote: null, held: [] });
        continue;
      }
      result.set(item.id, inventoryId);
      // A row this call created is "created" on its first line only.
      if (!existing && !carried.has(w)) result.created.add(item.id);
      carried.add(w);
      const r = roundOf.get(w) ?? 0;
      roundOf.set(w, r + 1);
      const kind = existing ? (existing.kind ?? null) : (createdKind.get(w) ?? null);
      (rounds[r] ??= []).push({ item, inventoryId, kind });
    }

    for (let r = 0; r < rounds.length; r += 1) {
      const round = rounds[r];
      // The house's price before this round: as read (or none, for a row this
      // call created) for the first, read again for every later round.
      const before = new Map<string, { bottle: number | string | null; glass: number | string | null }>();
      const againFailed = new Map<string, string>();
      if (r === 0) {
        for (const { item, inventoryId } of round) {
          const existing = existingByWine.get(keyOf(item)) ?? null;
          before.set(inventoryId, {
            bottle: existing?.menu_price_current ?? null,
            glass: existing?.menu_price_glass ?? null,
          });
        }
      } else {
        const ids = [...new Set(round.map((x) => x.inventoryId))];
        for (let at = 0; at < ids.length; at += WINE_ID_CHUNK) {
          const chunk = ids.slice(at, at + WINE_ID_CHUNK);
          const { data: again, error: againErr } = await client
            .from("restaurant_inventory")
            .select("id, menu_price_current, menu_price_glass")
            .eq("restaurant_id", restaurantId)
            .in("id", chunk);
          if (againErr) {
            for (const id of chunk) againFailed.set(id, againErr.message);
            continue;
          }
          for (const row of (again ?? []) as Array<{ id: string; menu_price_current: number | string | null; menu_price_glass: number | string | null }>) {
            before.set(String(row.id), { bottle: row.menu_price_current ?? null, glass: row.menu_price_glass ?? null });
          }
        }
      }
      const toWrite: Array<{ item: InsertedMenuItem; inventoryId: string; plan: CarryPlan }> = [];
      for (const { item, inventoryId, kind } of round) {
        const againErr = againFailed.get(inventoryId);
        if (againErr !== undefined) {
          const message = `the house's own row for this wine could not be read, so neither its price nor a blank-price flag was decided: ${againErr}`;
          this.logger.error(`menu line ${item.id} ("${item.name}"): ${message}`);
          priceSync.set(item.id, { outcome: "failed", error: message, flag: null, flagNote: null, held: [] });
          continue;
        }
        const plan = carryPlanOf(item, before.get(inventoryId) ?? { bottle: null, glass: null }, kind);
        writeBacks.push({ id: item.id, inventory_item_id: inventoryId, price_flag: plan.flag, price_flag_note: plan.flagNote });
        if (plan.bottle === null && plan.glass === null) {
          priceSync.set(item.id, { outcome: "no_price", error: null, flag: plan.flag, flagNote: plan.flagNote, held: [] });
          continue;
        }
        toWrite.push({ item, inventoryId, plan });
      }
      if (toWrite.length === 0) continue;
      const answers = await setHouseMenuPrices(
        client,
        {
          restaurantId,
          source: "import",
          changedBy: userId,
          // Dated by the choice of the menu, or now for a line added to the
          // current menu -- never by the line's own created_at (L11).
          effectiveFrom: dating.effectiveFrom,
          menuId: dating.menuId,
          reason: "menu line",
        },
        toWrite.map(({ item, inventoryId, plan }) => ({
          key: String(item.id),
          inventoryId,
          ...(plan.bottle !== null ? { bottle: plan.bottle } : {}),
          ...(plan.glass !== null ? { glass: plan.glass } : {}),
        })),
      );
      for (const { item, inventoryId, plan } of toWrite) {
        if (answers === null) {
          // The batch writer is not in this database yet: one call per line, as before.
          priceSync.set(item.id, await this.carryMenuPrice(item, restaurantId, inventoryId, userId, plan, dating));
          continue;
        }
        const a = answers.get(String(item.id));
        if (a?.ok) {
          priceSync.set(item.id, { outcome: a.result.outcome, error: null, flag: plan.flag, flagNote: plan.flagNote, held: a.result.held });
        } else {
          const message = a ? a.error : "The price writer's answer did not name this line; whether its price changed is unknown.";
          this.logger.error(`menu line ${item.id} ("${item.name}"): the house price was not updated: ${message}`);
          priceSync.set(item.id, { outcome: "failed", error: message, flag: plan.flag, flagNote: plan.flagNote, held: [] });
        }
      }
    }

    // 4. Every carried line's house link and price flag (null clears a flag an
    //    earlier choice left), in one call. A line whose write failed carries
    //    the reason; the price outcome itself is already decided.
    await this.writeBackLines(restaurantId, writeBacks, (id, message) => {
      const entry = priceSync.get(id);
      if (entry) entry.flagError = message;
    });

    return { inventoryMap: result, priceSync };
  }

  /**
   * Writes back many lines of one house in one call (menu proposal 2e):
   * `menu_items_write_back` sets only the keys each row names (house link,
   * submission, price flag and note). If that call is refused or does not say
   * how many rows it wrote -- the function not there yet, say -- each line is
   * written on its own, and a line whose write fails is handed to `onFail`
   * with the reason and logged loudly.
   */
  private async writeBackLines(
    restaurantId: string,
    rows: Array<{ id: string } & Record<string, unknown>>,
    onFail?: (menuItemId: string, message: string) => void,
  ): Promise<void> {
    if (rows.length === 0) return;
    const client = this.dbService.supabase;
    const { data, error } = await client.rpc("menu_items_write_back", {
      p_restaurant_id: restaurantId,
      p_rows: rows,
    });
    if (!error && typeof data === "number") {
      if (data !== rows.length) {
        this.logger.warn(`${rows.length - data} of ${rows.length} menu line(s) were gone when written back`);
      }
      return;
    }
    this.logger.warn(
      `menu lines were not written back in one call (${error?.message ?? "no count came back"}); writing them one by one`,
    );
    for (const { id, ...patch } of rows) {
      const { error: oneErr } = await client
        .from("menu_items")
        .update(patch)
        .eq("id", id)
        .eq("restaurant_id", restaurantId);
      if (oneErr) {
        this.logger.error(`menu line ${id}: ${Object.keys(patch).join(", ")} not written: ${oneErr.message}`);
        onFail?.(id, oneErr.message);
      }
    }
  }

  /**
   * One linked menu line's prices onto the house's own (see addToInventory).
   *
   * A BLANK PRICE KEEPS THE LAST KNOWN ONE, AND IS FLAGGED (founder,
   * 2026-09-21, answer 3: a blank price on a menu line keeps the last known
   * price, is flagged if unclear, and a manager can change it). A kind the
   * line leaves blank is never written, so the house's price for it stands;
   * when the house HAS a price for that kind, keeping it is the unclear case
   * -- the scan may have missed the column, or the menu may have dropped it --
   * so the line is flagged `blank_kept_last_known` with a sentence naming the
   * kept price.
   *
   * A LINE WITH NO PRICE AT ALL, FOR A WINE THE HOUSE HAS NO PRICE FOR, IS
   * FLAGGED TOO (founder, 2026-09-21, round 6c, verbatim: "Flag it"):
   * `blank_no_house_price`. The wine would stand on the current menu with no
   * price anywhere. A single blank kind beside a priced one, for a kind the
   * house never priced (most wines are not poured by the glass), is not
   * flagged: that is the ordinary shape of a wine list, not an unclear line.
   */
  private async carryMenuPrice(
    item: InsertedMenuItem,
    restaurantId: string,
    inventoryId: string,
    userId: string,
    plan: CarryPlan,
    dating: CarryDating,
  ): Promise<PriceSyncEntry> {
    const { bottle, glass, flag, flagNote } = plan;
    if (bottle === null && glass === null) return { outcome: "no_price", error: null, flag, flagNote, held: [] };
    try {
      const r = await setHouseMenuPrice(this.dbService.supabase, {
        restaurantId,
        inventoryId,
        ...(bottle !== null ? { bottle } : {}),
        ...(glass !== null ? { glass } : {}),
        source: "import",
        changedBy: userId,
        // Dated by the choice of the menu, or now for a line added to the
        // current menu -- never by the line's own created_at (L11).
        effectiveFrom: dating.effectiveFrom,
        menuId: dating.menuId,
        reason: "menu line",
      });
      return { outcome: r.outcome, error: null, flag, flagNote, held: r.held };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `menu line ${item.id} ("${item.name}"): the house price was not updated: ${message}`,
      );
      return { outcome: "failed", error: message, flag, flagNote, held: [] };
    }
  }

  private async getDefaultThresholdMin(restaurantId: string): Promise<number> {
    return readHouseThresholdMin(this.dbService.supabase, restaurantId);
  }

  private async markMenuUploaded(restaurantId: string): Promise<void> {
    const { error } = await this.dbService.supabase
      .from("user_onboarding_progress")
      .update({ menu_uploaded: true })
      .eq("restaurant_id", restaurantId);

    if (error) {
      this.logger.warn(
        `Failed to mark menu_uploaded for restaurant ${restaurantId}: ${error.message}`,
      );
      return;
    }

    // Check every user's progress row for this restaurant and set
    // completed_at for anyone who has now finished all three tasks.
    const { data: rows } = await this.dbService.supabase
      .from("user_onboarding_progress")
      .select(
        "id, menu_uploaded, vendor_added, team_member_invited, completed_at",
      )
      .eq("restaurant_id", restaurantId);

    const toComplete = (rows ?? []).filter(
      (row) =>
        row.menu_uploaded &&
        row.vendor_added &&
        row.team_member_invited &&
        !row.completed_at,
    );

    for (const row of toComplete) {
      const { error: completedErr } = await this.dbService.supabase
        .from("user_onboarding_progress")
        .update({ completed_at: new Date().toISOString() })
        .eq("id", row.id);

      if (completedErr) {
        this.logger.warn(
          `Failed to set completed_at for onboarding row ${row.id}: ${completedErr.message}`,
        );
      }
    }
  }

  /**
   * A person's setup, read from the house their session is in (OB-1, the
   * session's call under the 2026-11-07 /goal). The house facts (a menu
   * read, a menu made current, a supplier, an invite) come from the house's
   * own tables every time; the person's row keeps only checklist_dismissed.
   * A GET writes nothing; an invitee with no row still reads their house.
   * "Activated" = a CURRENT menu with a live line (ADR 0193: a kept draft
   * gives no stock and no prices); the threshold no longer gates it. This
   * read does not make any menu current: that is the person's choice, on the
   * first proof (#1053) or on /menu, and the web says which one is missing.
   * `completed_at` = when the last of current menu, supplier and invite held.
   * While the house has no invite, the person's own "No team yet"
   * (`no_team_yet_at`, r36 onboarding gap 12) settles the team step, so a
   * house run by its owner alone finishes. Read on its own: a failed read is
   * no answer and never fails the setup read.
   * It is derived, not remembered: if the house loses its only supplier or
   * its current menu, the step is undone again and the checklist says so
   * (putting the checklist away, `checklist_dismissed`, is what is kept).
   * An invite counts while it can still be used or once it was used; an
   * expired, unused invite does not (a revoked one is deleted, so it never
   * counts). A supplier counts whoever added it -- the person, a promoted
   * prospect, or a seller read off the house's own invoice.
   * A failed read throws; it is never taken for "not yet".
   * `next_steps` (readNextSteps) are read alongside and never throw: each
   * gives null when its own read fails.
   */
  async getOnboardingProgress(userId: string, restaurantId: string | null | undefined) {
    if (!restaurantId) {
      throw new NotFoundException(
        "This session is in no house yet, so there is no house setup to read.",
      );
    }
    const supabase = this.dbService.supabase;
    const fail = (what: string, message: string) =>
      new InternalServerErrorException(
        `Could not read this house's ${what} for its setup: ${message}`,
      );

    const [own, menuRead, menuCurrent, supplier, invite, house, nextSteps, noTeam] =
      await Promise.all([
        supabase
          .from("user_onboarding_progress")
          .select("id, checklist_dismissed")
          .eq("user_id", userId)
          .maybeSingle(),
        this.firstLiveMenuLine(restaurantId, "read"),
        this.firstLiveMenuLine(restaurantId, "current"),
        supabase
          .from("providers")
          .select("created_at")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .order("created_at", { ascending: true })
          .limit(1),
        supabase
          .from("organization_invites")
          .select("created_at")
          .eq("restaurant_id", restaurantId)
          .or(`used_at.not.is.null,expires_at.gt.${new Date().toISOString()}`)
          .order("created_at", { ascending: true })
          .limit(1),
        supabase
          .from("restaurants")
          .select("threshold_configured")
          .eq("id", restaurantId)
          .maybeSingle(),
        this.readNextSteps(restaurantId),
        this.readNoTeamYet(userId),
      ]);
    if (own.error) throw fail("setup row", own.error.message);
    if (supplier.error) throw fail("suppliers", supplier.error.message);
    if (invite.error) throw fail("invites", invite.error.message);
    if (house.error) throw fail("settings", house.error.message);

    // A fact holds when its first row exists; `since` is that row's time.
    const supplierRow = (supplier.data ?? [])[0] ?? null;
    const inviteRow = (invite.data ?? [])[0] ?? null;
    const noTeamYet = inviteRow === null && noTeam !== null;
    const teamSince = inviteRow ? inviteRow.created_at : noTeam;
    const times = [menuCurrent?.since, supplierRow?.created_at, teamSince];
    const completedAt =
      menuCurrent && supplierRow && (inviteRow || noTeamYet) && times.every(Boolean)
        ? (times as string[]).reduce((a, b) =>
            Date.parse(b) > Date.parse(a) ? b : a,
          )
        : null;

    return {
      id: own.data?.id ?? null,
      user_id: userId,
      restaurant_id: restaurantId,
      menu_uploaded: menuRead !== null,
      menu_current: menuCurrent !== null,
      vendor_added: supplierRow !== null,
      team_member_invited: inviteRow !== null,
      no_team_yet: noTeamYet,
      checklist_dismissed: !!own.data?.checklist_dismissed,
      completed_at: completedAt,
      threshold_configured: !!house.data?.threshold_configured,
      activated: menuCurrent !== null,
      next_steps: nextSteps,
    };
  }

  /** When this person answered "No team yet", or null (not answered, taken back, or not read). */
  private async readNoTeamYet(userId: string): Promise<string | null> {
    try {
      const { data, error } = await this.dbService.supabase
        .from("user_onboarding_progress")
        .select("no_team_yet_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data) return null;
      const at = (data as { no_team_yet_at?: unknown }).no_team_yet_at;
      return typeof at === "string" && at !== "" ? at : null;
    } catch {
      return null;
    }
  }

  /**
   * What leads past the menu to the house's costs (r28 onboarding gap 3, the
   * session's call under the 2026-11-07 /goal): the first goods on the list,
   * the house's mailbox, and the first invoice checked. These are the next
   * steps, not setup: they never decide `completed_at` or `activated`, so a
   * house that finished setup is not sent back into it.
   *
   * Each fact is read on its own. A read that fails gives `null` (not read),
   * never `false`: the setup above still answers, and the panel says the step
   * could not be read instead of calling it not done (absence is not health,
   * and a failed read is not absence).
   *
   * - goods_listed: an active good on the house's list (the desk's count).
   * - goods_counted: an active good someone has counted (`last_counted_at`
   *   is stamped only by a count, a_count_is_a_record). Making the first
   *   menu current puts every drink on the list at stock 0 with no count, so
   *   "on the list" is not "counted": the count step waits for this one
   *   (r36 onboarding gap 1).
   * - mailbox_connected: a live Gmail grant held for this house, to send or
   *   to read (the only mailbox a house can connect today).
   * - mailbox_sends: a live Gmail grant to SEND, held for this house. A
   *   letter written in Mail leaves from the house's address only with it
   *   (r36 onboarding gap 2). Orders do not: they leave from Mudavym's own
   *   mailbox in the house's name (procurement sends through GmailService,
   *   never through the house's grant).
   * - mailbox_reads: the house's mailbox IS read: a live grant holding the
   *   Gmail reading scope, held for this house, AND the house's switch
   *   `enable_house_inbox_read` on. These are the two facts the sender line
   *   (house-sender.service.ts) and the reader (house-inbox.service.ts)
   *   require; neither implies the other. False when no reading grant is
   *   held (the switch does not matter then) or the switch is off or has no
   *   row; null when the grants, or with a grant held the switch, could not
   *   be read. The mailbox step ticks on sends AND reads: the founder's
   *   condition for the send grant (2026-09-04) is that the house also
   *   receives on its own mailbox, the whole conversation here (r36 mail
   *   gap 4, r36 onboarding gap 2).
   * - invoice: "checked" once an invoice is verified (its costs are applied),
   *   else "waiting" while one is in and not yet checked, else "none".
   *   A rejected or superseded paper is neither.
   * - money_set: the house states its money (`restaurants.currency`). With
   *   none, an invoice that names no money and comes with no order is
   *   withheld (invoice-currency.ts), so the invoice step puts no cost on
   *   until it is set (r36 onboarding gap 6). Null when the read fails or
   *   finds no house row.
   */
  private async readNextSteps(restaurantId: string): Promise<{
    goods_listed: boolean | null;
    goods_counted: boolean | null;
    mailbox_connected: boolean | null;
    mailbox_sends: boolean | null;
    mailbox_reads: boolean | null;
    invoice: "none" | "waiting" | "checked" | null;
    money_set: boolean | null;
  }> {
    const supabase = this.dbService.supabase;
    // A read that throws or rejects (a dropped connection) is a failed read
    // like any other: it gives this fact `null` and never fails the setup.
    const settle = (
      query: () => PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ): Promise<{ data: unknown[] | null; error: unknown }> =>
      new Promise<PromiseLike<{ data: unknown[] | null; error: unknown }>>(
        (resolve) => resolve(query()),
      ).then(
        (read) => read,
        (error: unknown) => ({ data: null, error: error ?? "rejected" }),
      );
    const [goods, counted, mailbox, checked, waiting, money, readSwitch] = await Promise.all([
      settle(() =>
        supabase
          .from("restaurant_inventory")
          .select("id")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .eq("is_active", true)
          .limit(1),
      ),
      settle(() =>
        supabase
          .from("restaurant_inventory")
          .select("id")
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .eq("is_active", true)
          .not("last_counted_at", "is", null)
          .limit(1),
      ),
      settle(() =>
        supabase
          .from("integration_oauth_connections")
          .select("integration_id, scopes")
          .eq("restaurant_id", restaurantId)
          .in("integration_id", ["gmail_send", "gmail_read"])
          .is("revoked_at", null),
      ),
      settle(() =>
        supabase
          .from("procurement_documents")
          .select("id")
          .eq("restaurant_id", restaurantId)
          .eq("doc_type", "invoice")
          .eq("status", "verified")
          .limit(1),
      ),
      settle(() =>
        supabase
          .from("procurement_documents")
          .select("id")
          .eq("restaurant_id", restaurantId)
          .eq("doc_type", "invoice")
          .in("status", ["received", "extracting", "needs_review"])
          .limit(1),
      ),
      settle(() =>
        supabase
          .from("restaurants")
          .select("currency")
          .eq("id", restaurantId)
          .limit(1),
      ),
      // The house's reading switch, read as house-inbox-flag.ts reads it (the
      // settings row of an EAV table). Not that helper: it answers false on a
      // failed read, and a failed read here is null, never "off".
      settle(() =>
        supabase
          .from(FEATURE_FLAGS_TABLE)
          .select(HOUSE_INBOX_FLAG)
          .eq("restaurant_id", restaurantId)
          .eq("flag_name", SETTINGS_ROW_FLAG_NAME)
          .limit(1),
      ),
    ]);
    const held = (read: { data: unknown[] | null; error: unknown }) =>
      read.error ? null : (read.data ?? []).length > 0;
    const isChecked = held(checked);
    const isWaiting = held(waiting);
    let invoice: "none" | "waiting" | "checked" | null;
    if (isChecked === true) invoice = "checked";
    else if (isChecked === null) invoice = null;
    else if (isWaiting === null) invoice = null;
    else invoice = isWaiting ? "waiting" : "none";
    return {
      goods_listed: held(goods),
      goods_counted: held(counted),
      mailbox_connected: held(mailbox),
      mailbox_sends: mailbox.error
        ? null
        : ((mailbox.data ?? []) as Array<{ integration_id?: unknown }>).some(
            (grant) => grant.integration_id === "gmail_send",
          ),
      mailbox_reads: (() => {
        if (mailbox.error) return null;
        const grants = (mailbox.data ?? []) as Array<{ scopes?: unknown }>;
        const readGrant = grants.some(
          (grant) =>
            Array.isArray(grant.scopes) &&
            grant.scopes.includes(GMAIL_READ_SCOPE),
        );
        if (!readGrant) return false;
        if (readSwitch.error) return null;
        const row = ((readSwitch.data ?? []) as Array<Record<string, unknown>>)[0];
        return row?.[HOUSE_INBOX_FLAG] === true;
      })(),
      invoice,
      money_set: (() => {
        if (money.error) return null;
        const row = ((money.data ?? []) as Array<{ currency?: unknown }>)[0];
        if (!row) return null;
        return typeof row.currency === "string" && row.currency.trim() !== "";
      })(),
    };
  }

  /**
   * The house's first live menu line (a `menu_items` row
   * that is not discarded), on a version that is not archived ("read") or on
   * the current version ("current"), with when it was written; null when
   * there is none. Lines are
   * counted where they live, whatever put them there -- a read, a CSV, lines
   * typed in review -- never from `lines_extracted` (#770). A failed read
   * throws.
   */
  private async firstLiveMenuLine(
    restaurantId: string,
    which: "read" | "current",
  ): Promise<{ since: string | null } | null> {
    let query = this.dbService.supabase
      .from("menu_items")
      .select("created_at, restaurant_menus!inner(status)")
      .eq("restaurant_id", restaurantId)
      .neq("status", "discarded");
    query =
      which === "current"
        ? query.eq("restaurant_menus.status", "active")
        : query.neq("restaurant_menus.status", "archived");
    const { data, error } = await query
      .order("created_at", { ascending: true })
      .limit(1);
    if (error) {
      throw new InternalServerErrorException(
        `Could not read this house's menus for its setup: ${error.message}`,
      );
    }
    const first = (data ?? [])[0];
    return first ? { since: first.created_at ?? null } : null;
  }

  async setDefaultThreshold(
    restaurantId: string,
    thresholdMin: number,
  ): Promise<{ default_threshold_min: number; threshold_configured: true }> {
    const { error } = await this.dbService.supabase
      .from("restaurants")
      .update({
        default_threshold_min: thresholdMin,
        threshold_configured: true,
      })
      .eq("id", restaurantId);

    if (error) {
      throw new Error(`Failed to set default threshold: ${error.message}`);
    }

    return { default_threshold_min: thresholdMin, threshold_configured: true };
  }

  /**
   * Only the person's own flag is written: putting the checklist away. The
   * house facts (menu, supplier, invite) are read from the house in
   * `getOnboardingProgress` and a client cannot set them; a body that names
   * them changes nothing (older clients still send `vendor_added`). A person
   * with no row gets one, in the session's house. Answers the progress read.
   */
  async updateOnboardingProgress(
    userId: string,
    restaurantId: string | null | undefined,
    dto: UpdateOnboardingProgressDto,
  ) {
    // The person's own answers: putting the checklist away, and "No team
    // yet" on the invite step (true stamps when it was said, false takes it
    // back). Both go in one write of the person's row.
    const answers: { checklist_dismissed?: boolean; no_team_yet_at?: string | null } = {};
    if (dto.checklist_dismissed !== undefined) {
      answers.checklist_dismissed = dto.checklist_dismissed;
    }
    if (dto.no_team_yet !== undefined) {
      answers.no_team_yet_at = dto.no_team_yet ? new Date().toISOString() : null;
    }
    if (Object.keys(answers).length > 0) {
      if (!restaurantId) {
        throw new NotFoundException(
          dto.checklist_dismissed !== undefined
            ? "This session is in no house yet, so there is no checklist to put away."
            : "This session is in no house yet, so there is no setup to answer.",
        );
      }
      // Update the person's row (user_id is UNIQUE); with none, insert one.
      // Two first-time PATCHes at once both find no row: the loser's insert
      // hits the unique index (23505) and updates the winner's row instead
      // of answering 500. Not an upsert: that would rewrite the row's
      // restaurant_id, which the menu self-heal still keys on.
      const dismissed = answers;
      const updateOwn = () =>
        this.dbService.supabase
          .from("user_onboarding_progress")
          .update(dismissed)
          .eq("user_id", userId)
          .select("id");
      const notPutAway = (message: string) =>
        new InternalServerErrorException(
          dto.checklist_dismissed !== undefined
            ? `The checklist was not put away: ${message}`
            : `The answer "No team yet" was not kept: ${message}`,
        );
      const updated = await updateOwn();
      if (updated.error) throw notPutAway(updated.error.message);
      if ((updated.data ?? []).length === 0) {
        const inserted = await this.dbService.supabase
          .from("user_onboarding_progress")
          .insert({
            user_id: userId,
            restaurant_id: restaurantId,
            // Named, not spread, so the capture guard can read the columns
            // (check_order_capture_contract.py). An answer not given is
            // undefined, which the JSON body leaves out, as the spread did.
            checklist_dismissed: dismissed.checklist_dismissed,
            no_team_yet_at: dismissed.no_team_yet_at,
          });
        if (inserted.error?.code === "23505") {
          const again = await updateOwn();
          if (again.error) throw notPutAway(again.error.message);
        } else if (inserted.error) {
          throw notPutAway(inserted.error.message);
        }
      }
    }
    return this.getOnboardingProgress(userId, restaurantId);
  }
}

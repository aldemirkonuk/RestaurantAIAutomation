/**
 * Menus API Service
 *
 * Handles menu import and onboarding progress API calls.
 * All three import methods (scan, csv, manual) use the same POST endpoint.
 */

import { apiClient, getActiveRestaurantId } from './client'
import type { GuestMenu } from '../../pages/menu/next/MenuGuestView'

export interface WineExtractItem {
  name: string
  producer?: string
  category?: string
  vintage?: string
  region?: string
  grape_variety?: string
  by_glass_price?: number
  bottle_price?: number
  raw_text?: string
}

/** One printed size of a menu line (r109 menu-g3): its label, volume when printed, and price. */
export interface PrintedSize {
  label: string
  ml: number | null
  price: number
}

/**
 * One option or add-on a menu line prints (r112 menu-g2, kept by the gateway;
 * shown from r113). `delta_minor` is integer minor units of the house money,
 * null when no price is printed or it was in another money. Never a house price.
 */
export interface PrintedOption {
  label: string
  delta_minor: number | null
  price_kind: 'add' | 'replace' | null
}

export interface MenuImportReviewItem {
  menuItemId: string
  submissionId: string | null
  name: string
  producer: string | null
  category: string | null
  vintage: string | null
  region: string | null
  grapeVariety: string | null
  /** r111 menu-g3: the line's name in a second printed language, as printed; absent from an older gateway. */
  nameAlt?: string | null
  byGlassPrice: number | null
  bottlePrice: number | null
  /** Every size the line prints, as printed (r109 menu-g3); shown, never carried. */
  printedSizes?: PrintedSize[] | null
  /** r113 menu-g2b: the options the line prints, as kept; shown, never carried. Absent from an older gateway. */
  printedOptions?: PrintedOption[] | null
  rawText: string | null
  /** r110 menu-g4: the line's page in the kept file; absent or null when not known. */
  printedPage?: number | null
  matched: boolean
  needsReview: boolean
  /** Present only when the extractor already returned a box. Never invented. */
  bbox?: {
    x: number
    y: number
    width: number
    height: number
    page?: number
    pageWidth?: number
    pageHeight?: number
  } | null
  /**
   * What this line did to the house's own bottle/glass price (ADR 0193:
   * a menu update changes the house price). `failed` carries the reason in
   * `priceSyncError`; the page says so rather than implying the price moved.
   */
  priceSync?: 'changed' | 'unchanged' | 'stale' | 'locked' | 'no_price' | 'not_linked' | 'not_current' | 'kitchen_line' | 'failed'
  priceSyncError?: string | null
  /**
   * Set when a blank menu price kept the house's last known one (founder,
   * 2026-09-21), or when the line shows no price for a wine the house has no
   * price for either (round 6c: "Flag it").
   */
  priceFlag?: 'blank_kept_last_known' | 'blank_no_house_price' | null
  priceFlagNote?: string | null
  /** ADR 0193 round 3: every kind a price lock held, with its lock. */
  priceHeld?: HeldKind[]
}

/**
 * A menu read is KEPT as its own version, in draft (ADR 0193, menu versions):
 * it is not the current menu and has not touched the house's prices until an
 * owner or manager makes it current.
 */
export interface MenuImportResult {
  menuId: string
  /** False for a new read; a reopened read says whether it is current now. */
  current?: boolean
  /** The same file was read before: this is that read (gateway: same bytes reopen it). */
  reopened?: { readAt: string | null }
  /** How many photos this upload joined into the one menu. */
  pages?: number
  itemsExtracted: number
  submissionsCreated: number
  items: MenuImportReviewItem[]
  /** Client-only: the page photo from this session, if we still have it. */
  sourceImage?: string | null
  /** Whether the source file (photo, PDF, CSV) was kept, and why not when it was not. */
  source?: { kept: boolean; failure: string | null }
  /** The parts of the file a scan could not read (ADR 0213 #17). */
  warnings?: MenuReadWarning[]
  /** A file read's rows it could not take whole, and why (csv-parser.service.ts `CsvRowIssue`). */
  notes?: MenuReadNote[]
}

/**
 * Why a scan holds fewer lines than its file (gateway `MenuReadWarning`).
 * `pages` is 1-based, or null when no narrower range is known.
 */
export interface MenuReadWarning {
  kind: 'truncated' | 'chunk_failed' | 'page_cap' | 'unreadable_reply' | 'ambiguous_price' | string
  pages: { first: number; last: number } | null
}

/** One plain sentence for one warning, naming its pages when they are known. */
export function readWarningSentence(w: MenuReadWarning): string {
  const p = w.pages
  const one = !!p && p.first === p.last
  const pages = p ? (one ? `Page ${p.first}` : `Pages ${p.first}–${p.last}`) : null
  const was = one ? 'was' : 'were'
  const them = one ? 'it' : 'them'
  switch (w.kind) {
    case 'chunk_failed':
      return pages
        ? `${pages} could not be read; send ${them} again.`
        : 'Part of this file could not be read; send it again.'
    case 'truncated':
      return pages
        ? `${pages} ${was} cut off partway, so some lines may be missing; send ${them} again as a smaller file.`
        : 'The reading was cut off partway, so some lines may be missing; send the menu again in smaller files.'
    case 'page_cap':
      return pages
        ? `${pages} ${was} not read, because only the first ${p!.first - 1} pages of a file are read; send ${them} as a file of ${them === 'it' ? 'its' : 'their'} own.`
        : 'Pages past the first 120 were not read; send them as a file of their own.'
    case 'unreadable_reply':
      return pages
        ? `${pages} came back in a form that could not be read; send ${them} again.`
        : 'The reading came back in a form that could not be read; send the file again.'
    case 'ambiguous_price':
      return 'A price like 1,250 could mean 1250 or 1.25, so that line was not read; write the price with a dot (1250 or 1.25) and send it again.'
    default:
      return 'Part of this file may not have been read; send it again.'
  }
}

/** One row a CSV/XLSX read could not take whole. `row` is 1-based; the header is row 1. */
export interface MenuReadNote {
  row: number
  reason:
    | 'no_name'
    | 'no_name_column'
    | 'price_column_not_read'
    | 'price_column_read_as_bottle'
    | 'column_not_read'
    | 'cell_error'
    /** Not a row (`row` is 0): these bytes are a menu the house already keeps; `raw` is its status. */
    | 'same_file'
    /** Not a row (`row` is 0): whether the file was read before could not be looked up. */
    | 'same_file_unchecked'
    | 'no_number'
    | 'two_readings'
    | 'negative'
    | 'too_large'
    | 'too_precise'
    | 'unreadable'
    | 'more_cells_than_header'
    | 'unclosed_quote'
  field?: string
  raw?: string
  /** The worksheet the row is on; said only when the workbook has more than one visible sheet. */
  sheet?: string
}

export const MENU_CADENCES = ['weekly', 'monthly', 'quarterly', 'yearly', 'none'] as const
export type MenuCadence = (typeof MENU_CADENCES)[number]

/** Optional labels a person may give a menu when it is read. Never defaulted. */
export interface MenuReadLabels {
  cadence?: MenuCadence
  /** A day (YYYY-MM-DD) or just a month (YYYY-MM). */
  menuDate?: string
  /** Read this file again even though the house already read the same bytes. */
  readAgain?: boolean
  /** Told once the server has the file and is reading it in the background. */
  onReading?: (menuId: string) => void
  /** The share of the file the server has received, 0 to 1 (null when the size is unknown). */
  onUploadProgress?: (share: number | null) => void
  /** Stops the wait on a background read (the person went on, or left the page); the read itself goes on. */
  signal?: AbortSignal
  /** Told on each poll of a background read: the pages done, or null while the count is unknown. */
  onReadProgress?: (progress: MenuReadProgress | null) => void
}

export type MenuImportSuccess = (
  result: MenuImportResult,
  source?: { image?: string | null },
) => void

export type EditableMenuItemField =
  | 'name'
  | 'producer'
  | 'category'
  | 'vintage'
  | 'region'
  | 'grape_variety'
  | 'by_glass_price'
  | 'bottle_price'
  | 'printed_name_alt'

/**
 * The setup of the house the session is in (OB-1). The house facts are read
 * from the house's own tables on every GET; only `checklist_dismissed` is the
 * person's own. An invitee with no row of their own still gets the house's
 * facts (id null), never a 404.
 */
export interface OnboardingProgress {
  /** The person's own row, or null when they have none yet (most invitees). */
  id: string | null
  user_id: string
  restaurant_id: string
  /** A kept menu (not archived) with at least one live line. */
  menu_uploaded: boolean
  /** The house's CURRENT menu has at least one live line. */
  menu_current: boolean
  vendor_added: boolean
  team_member_invited: boolean
  /** This person answered "No team yet" and the house has no invite. Absent from an older gateway. */
  no_team_yet?: boolean
  checklist_dismissed: boolean
  /** When the last of current menu, supplier and invite (or, with none, this person's "No team yet") held; null while one is missing (derived, not remembered). */
  completed_at: string | null
  /** Reported only; it no longer gates activation (no screen sets it). */
  threshold_configured: boolean
  /** The house has a current menu with a live line: stock and prices come from it. */
  activated: boolean
  /**
   * What leads past the menu to the house's costs (r28 gap 3). Never part of
   * setup: they decide neither `completed_at` nor `activated`. `null` = that
   * read failed (not "not done"). Absent from an older gateway.
   */
  next_steps?: OnboardingNextSteps
}

export interface OnboardingNextSteps {
  /** An active good on the house's list. */
  goods_listed: boolean | null
  /**
   * An active good someone has counted. The first current menu puts its
   * drinks on the list uncounted, so this, not goods_listed, is the count
   * step. Absent from an older gateway.
   */
  goods_counted?: boolean | null
  /** A live Gmail grant held for this house (sending or reading). */
  mailbox_connected: boolean | null
  /**
   * A live Gmail grant to send, held for this house: a letter written in
   * Mail leaves from the house's address. Orders do not (they leave from
   * Mudavym's mailbox in the house's name). Absent from an older gateway.
   */
  mailbox_sends?: boolean | null
  /**
   * The house's mailbox is read: a live Gmail reading grant held for this
   * house AND its reading switch on. Then what the house's vendors send to
   * that address comes into Mail. Absent from an older gateway; null when
   * its read failed.
   */
  mailbox_reads?: boolean | null
  /** "checked" once an invoice is verified, "waiting" while one is in, else "none". */
  invoice: 'none' | 'waiting' | 'checked' | null
  /**
   * The house states its money. With none, an invoice that names no money
   * and comes with no order puts no cost on. Absent from an older gateway;
   * null when its read failed.
   */
  money_set?: boolean | null
}

type MenuImportData =
  | { imageBase64: string; csvContent?: never; items?: never; fileBase64?: never }
  /** Several photos of ONE menu, in page order: one menu, one version (at most 20). */
  | { images: string[]; imageBase64?: never; csvContent?: never; items?: never; fileBase64?: never }
  | { csvContent: string; imageBase64?: never; items?: never; fileBase64?: never }
  | { items: WineExtractItem[]; imageBase64?: never; csvContent?: never; fileBase64?: never }
  | { fileBase64: string; imageBase64?: never; csvContent?: never; items?: never }

/**
 * A refused or failed read in words: the gateway's sentence, then one sentence
 * per page it could not read (QA round 7a: the wizard said only the first).
 */
export function readRefusalWords(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: unknown; warnings?: unknown } }; message?: string }
  const m = e?.response?.data?.message
  const head = (typeof m === 'string' && m) || (Array.isArray(m) && m.length ? String(m[0]) : '') || e?.message || fallback
  const w = e?.response?.data?.warnings
  const tail = Array.isArray(w)
    ? (w as unknown[]).filter((x): x is MenuReadWarning => !!x && typeof x === 'object').map(readWarningSentence)
    : []
  return [head, ...tail].join(' ')
}

/**
 * The pages a long background read has done (r113 menu-g6): the server's own
 * page chunks, never the upload's bytes. `pagesDone` never goes back within
 * one `pagesTotal`; a read that restarts as a finer split says its new count.
 */
export interface MenuReadProgress {
  pagesDone: number
  pagesTotal: number
}

/** Where a background read stands (`GET /menu-versions/:id/read`). */
export interface MenuReadStatus {
  menuId: string
  state: 'reading' | 'done' | 'failed'
  failure: string | null
  warnings: MenuReadWarning[]
  reply: MenuImportResult | null
  /** Only while reading, and only when the server knows the page count (an older gateway sends none). */
  progress?: MenuReadProgress | null
}

/** A progress the page can draw: whole pages, a count of at least one, never more done than the count. */
export function readProgressOf(v: unknown): MenuReadProgress | null {
  const p = v as { pagesDone?: unknown; pagesTotal?: unknown } | null | undefined
  const done = p?.pagesDone
  const total = p?.pagesTotal
  if (!Number.isInteger(done) || !Number.isInteger(total)) return null
  if ((total as number) < 1 || (done as number) < 0 || (done as number) > (total as number)) return null
  return { pagesDone: done as number, pagesTotal: total as number }
}

export async function readMenuStatus(menuId: string, signal?: AbortSignal): Promise<MenuReadStatus> {
  const response = await apiClient.get<MenuReadStatus>(
    `/menu-versions/${menuId}/read`,
    ...(signal ? [{ signal }] : []),
  )
  return response.data
}

/**
 * A read that ended without a line, or with an error. Shaped like the
 * gateway's own 422 so every caller that already says `response.data.message`
 * and its `warnings` says this one too.
 */
export class MenuReadFailed extends Error {
  readonly response: { status: number; data: { message: string; warnings: MenuReadWarning[]; menuId: string } }
  constructor(menuId: string, message: string, warnings: MenuReadWarning[], status = 422) {
    super(message)
    this.name = 'MenuReadFailed'
    this.response = { status, data: { message, warnings, menuId } }
  }
}

/** How long the page waits on one read before it says the read goes on without it. */
export const READ_WAIT_MS = 20 * 60 * 1000

/** Polls in a row that may fail (network, 5xx, 408, 429) before the page stops waiting. */
export const MAX_MISSED_POLLS = 8

/**
 * Whether a failed poll can never succeed by asking again: any 4xx but a
 * timeout (408) or a throttle (429). A 401/403 (the session ended, or the
 * person is no longer in this house) and a 404 (the read is gone) end the
 * wait at once instead of leaving "Reading…" up for twenty minutes.
 */
function pollIsRefused(err: unknown): boolean {
  const code = (err as { response?: { status?: unknown } })?.response?.status
  return typeof code === 'number' && code >= 400 && code < 500 && code !== 408 && code !== 429
}

/** Wait on a background read until it is done or failed. Exported for tests. */
export async function waitForRead(
  menuId: string,
  opts: {
    sleep?: (ms: number) => Promise<void>
    now?: () => number
    signal?: AbortSignal
    onProgress?: (progress: MenuReadProgress | null) => void
  } = {},
): Promise<MenuImportResult> {
  const { signal } = opts
  // An abort ends the wait, not the read: the server goes on, and /house asks after it.
  const stopIfAborted = () => {
    if (signal?.aborted) throw new DOMException('The wait on the read was stopped.', 'AbortError')
  }
  const sleep =
    opts.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', done)
          resolve()
        }
        const timer = setTimeout(done, ms)
        signal?.addEventListener('abort', done, { once: true })
      }))
  const now = opts.now ?? Date.now
  const started = now()
  let missed = 0
  for (let i = 0; ; i++) {
    // Quick at first (a one-page photo takes seconds), then every few seconds.
    stopIfAborted()
    await sleep(i < 10 ? 1500 : 4000)
    stopIfAborted()
    let status: MenuReadStatus
    try {
      status = await readMenuStatus(menuId, signal)
      missed = 0
    } catch (err) {
      stopIfAborted()
      // A refusal is said at once (the caller shows the gateway's words).
      if (pollIsRefused(err)) throw err
      // A missed poll is not the read's failure, but many in a row end the wait.
      missed += 1
      if (missed >= MAX_MISSED_POLLS || now() - started > READ_WAIT_MS) {
        throw new MenuReadFailed(
          menuId,
          'Lost touch with the read: the server did not answer several times in a row. The read goes on; it shows on the menu page when it is done.',
          [],
          202,
        )
      }
      continue
    }
    stopIfAborted()
    if (status.state === 'done') {
      return status.reply ?? { menuId, itemsExtracted: 0, submissionsCreated: 0, items: [], warnings: status.warnings }
    }
    if (status.state === 'failed') {
      throw new MenuReadFailed(menuId, status.failure ?? 'The read failed and gave no reason.', status.warnings)
    }
    opts.onProgress?.(readProgressOf(status.progress))
    if (now() - started > READ_WAIT_MS) {
      throw new MenuReadFailed(
        menuId,
        'Still reading after 20 minutes. The read goes on; it shows on the menu page when it is done.',
        [],
        202,
      )
    }
  }
}

export async function importMenu(
  method: 'scan' | 'csv' | 'manual',
  data: MenuImportData,
  labels: MenuReadLabels = {}
): Promise<MenuImportResult> {
  // The backend DTO requires restaurantId (@IsUUID(), no @IsOptional) with a
  // global forbidNonWhitelisted ValidationPipe — omitting it 400s before the
  // import ever runs. X-Restaurant-Id header alone is not read by the DTO.
  const restaurantId = getActiveRestaurantId()
  const response = await apiClient.post<MenuImportResult & { reading?: true }>('/menus/import', {
    method,
    data,
    restaurantId,
    // Sent only when the person gave them: a missing tag stays missing.
    ...(labels.cadence ? { cadence: labels.cadence } : {}),
    ...(labels.menuDate ? { menuDate: labels.menuDate } : {}),
    ...(labels.readAgain ? { readAgain: true } : {}),
  }, {
    ...(labels.onUploadProgress
      ? {
          onUploadProgress: (e: { loaded: number; total?: number }) =>
            labels.onUploadProgress?.(e.total ? e.loaded / e.total : null),
        }
      : {}),
  })
  // A scan is read in the background (founder 2026-11-07): the reply names the
  // version being read, and the page waits on it in short polls, so no read
  // is cut off by the client's 30-second timeout.
  if (!response.data.reading) return response.data
  labels.onReading?.(response.data.menuId)
  const done = await waitForRead(response.data.menuId, {
    signal: labels.signal,
    ...(labels.onReadProgress ? { onProgress: labels.onReadProgress } : {}),
  })
  return { ...done, pages: response.data.pages ?? done.pages }
}

/** What a link read says when the gateway's own words are not a sentence (a 404/405 router reply, a fault). */
export const LINK_NOT_READ = 'That page could not be read. Send a photo, a PDF or a sheet of the menu instead.'

/**
 * Read a menu from a web link (DD-r108-66, r111 menu-r111-6; the client half of
 * #2252 rebuilt on POST /menus/import-url). The gateway fetches the link inside
 * its SSRF fence; the browser never does, so CORS never decides. The house and
 * the person come from the session on the gateway, so no restaurantId is sent.
 * A read that goes on in the background is waited on as a scan is.
 */
export async function importMenuFromUrl(url: string, labels: Pick<MenuReadLabels, 'onReading' | 'onReadProgress'> = {}): Promise<MenuImportResult> {
  let reply: MenuImportResult & { reading?: true }
  try {
    reply = (await apiClient.post<MenuImportResult & { reading?: true }>('/menus/import-url', { url })).data
  } catch (err) {
    const status = (err as { response?: { status?: unknown } })?.response?.status
    // A refusal's sentence (422 from the fence, 400 for a bad link, 403) is the
    // gateway's own and is said as written. A 404 or 405 is the router's
    // "Cannot POST ..." (no reader at that address) and a 5xx is a fault:
    // neither is a sentence for the house (0b7362473, r108).
    if (typeof status === 'number' && (status === 404 || status === 405 || status >= 500)) {
      throw new Error(LINK_NOT_READ)
    }
    throw err
  }
  if (!reply.reading) return reply
  labels.onReading?.(reply.menuId)
  return waitForRead(reply.menuId, { onProgress: labels.onReadProgress })
}

/**
 * One field of one line, corrected. A price correction on the CURRENT menu also
 * moves the house's own price (ADR 0193) and says what happened in `priceSync`;
 * `newValue` is what was stored ("45,50" comes back "45.5").
 */
export interface MenuItemCorrection {
  menuItemId: string
  fieldName: string
  newValue: string
  priceSync?: MenuImportReviewItem['priceSync']
  priceSyncError?: string | null
  priceHeld?: HeldKind[]
}

export async function reviewMenuItem(
  menuItemId: string,
  fieldName: EditableMenuItemField,
  newValue: string
): Promise<MenuItemCorrection> {
  const response = await apiClient.patch(`/menus/items/${menuItemId}`, { fieldName, newValue })
  return response.data
}

export async function addMenuItem(
  menuId: string,
  item: WineExtractItem
): Promise<MenuImportReviewItem> {
  const response = await apiClient.post<MenuImportReviewItem>('/menus/items', {
    menuId,
    ...item,
  })
  return response.data
}

/** One line of the active menu, as `GET /menus/:restaurantId` returns it. */
export interface MenuLine {
  id: string
  name: string
  producer: string | null
  category: string | null
  vintage: string | null
  region: string | null
  country: string | null
  grape_variety: string | null
  by_glass_price: number | null
  bottle_price: number | null
  wine_library_id: string | null
  inventory_item_id: string | null
  source: 'scan' | 'csv' | 'manual'
  status: 'approved' | 'flagged' | 'in_review'
  /** Blank menu price: the house kept its last known one, or had none either; a manager can change it. */
  price_flag?: 'blank_kept_last_known' | 'blank_no_house_price' | null
  price_flag_note?: string | null
  /**
   * Why `status` is 'flagged', from the gateway's own notes (menu-line-view.ts
   * `flagReasonOf`); null when it is not. Absent from an older gateway.
   */
  flag_reason?: 'corrected' | 'added_by_hand' | 'past_free_limit' | 'unknown' | null
  /** For a correction: the field a manager corrected. */
  flag_field?: string | null
  /** The line's place on the menu as printed (r108 menu-g14); null for a line read before places were kept. */
  line_no?: number | null
  /** The line's description as the menu prints it (r108 menu-g10); absent from an older gateway. */
  description?: string | null
  /** r111 menu-g3: the line's name in a second printed language, as printed; absent from an older gateway. */
  printed_name_alt?: string | null
  /**
   * Dietary or allergen marks the menu PRINTS beside the line, as printed
   * (r108 menu-g10). Never inferred; none is never "free of".
   */
  printed_marks?: string[] | null
  /** Every size the line prints, as printed (r109 menu-g3); never a house price. Absent from an older gateway. */
  printed_sizes?: PrintedSize[] | null
  /** r113 menu-g2b: the options the line prints, as kept; never a house price. Absent from an older gateway. */
  printed_options?: PrintedOption[] | null
  /** r112 menu-g1: when the line's "sold out today" mark ends; null or past means not sold out. Absent from an older gateway. */
  sold_out_until?: string | null
  created_at: string
  /**
   * The gateway's kitchen split (menu-line-view.ts isKitchenLine), sent to every
   * member: a dish on the menu, never carried to the house. Absent from an older
   * gateway; the page then works it out with the same test.
   */
  kitchen_line?: boolean
}

export interface ActiveMenu {
  menuId: string | null
  name: string | null
  status: string | null
  items: MenuLine[]
  /** r113 menu-r113-g7: when this menu replaced an older one (the changes cue); null when it replaced none. */
  changedSince?: string | null
  /** True when the gateway could not tell: the cue says so in words. */
  changedSinceUnread?: boolean
}

/**
 * The active menu and its items — `/menu`'s read path (ADR 0160 sec110 item
 * 7). `menuId: null` means this restaurant has no active menu row yet
 * (nothing has been imported or created) — a different fact from "an empty
 * menu", and the page distinguishes them.
 */
/** r112 menu-g3: one current line whose till price differs from every price the menu prints. */
export interface TillPriceLine {
  menuItemId: string
  name: string
  /** Integer minor units of the house money (TillPrices.exponent digits). */
  tillMinor: number
  menuMinor: number
  sales: number
  of: number
  firstSale: string
  pairedBy: 'good' | 'name'
}

export interface TillPrices {
  menuId: string | null
  currency: string | null
  exponent: number | null
  since: string
  checksRead: number
  /** "read the latest N checks" when the read stopped early. */
  said: string | null
  reason: string | null
  lines: TillPriceLine[]
  /** r113: the house's IANA zone, so "since 19 Nov" is the house's day; absent from an older gateway. */
  timezone?: string | null
  timezoneReason?: string | null
}

/** r112 menu-g3: what the till rang beside the menu's price (any member, read-only, cached 10 min). */
export async function getTillPrices(restaurantId: string): Promise<TillPrices> {
  const response = await apiClient.get<TillPrices>(`/menu-versions/${restaurantId}/till-prices`)
  return response.data
}

/** r113 menu-g1: a till name and how many times it rang in the window. */
export interface TillName {
  name: string
  rings: number
}

/** r113 menu-g1: what the till says about the current menu (owner or manager, read-only). */
export interface TillCoverage {
  menuId: string | null
  timezone: string | null
  timezoneReason: string | null
  /** Why nothing was compared (no current menu); null when it was. */
  reason: string | null
  since: string
  checksRead: number
  said: string | null
  tillOnly: TillName[]
  tillOnlyMore: number
  notCompared: TillName[]
  notComparedMore: number
  /** null when no line could be judged (the read stopped early); notRungWhy says why. */
  notRung: Array<{ menuItemId: string; name: string; kind: 'kitchen' | 'drink' }> | null
  judgedKinds: Array<'kitchen' | 'drink'>
  unjudgedKinds: Array<'kitchen' | 'drink'>
  notRungWhy: string | null
  /** Lines of a judged kind on the menu 14 days or more; 0 means none could be called not rung. */
  judgedLines: number
  /** Lines of a judged kind whose start is not known. */
  unknownAge: number
}

export async function getTillCoverage(restaurantId: string): Promise<TillCoverage> {
  const response = await apiClient.get<TillCoverage>(`/menu-versions/${restaurantId}/till-coverage`)
  return response.data
}

/** r113 menu-g2: a ticked line the server copied as it is, and why. */
export interface TillDraftSkip {
  menuItemId: string
  name: string | null
  why: string
}

/** r113 menu-g2: what `POST /menu-versions/:restaurantId/till-prices/draft` answers. */
export interface TillPriceDraft {
  /** The NEW draft; the current menu is not touched. */
  menuId: string
  name: string
  lines: number
  copiedAt: string
  timezone: string | null
  changed: Array<{ menuItemId: string; name: string; field: 'bottle_price' | 'by_glass_price'; from: number; to: number }>
  skipped: TillDraftSkip[]
}

/**
 * r113 menu-g2: the ticked lines' till prices into a new draft. Only ids are
 * sent: the server reads the till's prices again and never takes one from here.
 */
export async function tillPricesIntoDraft(restaurantId: string, body: { menuId: string; lineIds: string[]; deviceZone?: string }): Promise<TillPriceDraft> {
  const response = await apiClient.post<TillPriceDraft>(`/menu-versions/${restaurantId}/till-prices/draft`, body)
  return response.data
}

export async function getMenu(restaurantId: string): Promise<ActiveMenu> {
  const response = await apiClient.get<ActiveMenu>(`/menus/${restaurantId}`)
  return response.data
}

/**
 * Soft-removes one line (status -> 'discarded'; migration 20260922230100).
 * Never a DELETE — the row and what it cost stays in the record.
 */
export interface SoldOutReply {
  menuItemId: string
  soldOut: boolean
  until: string | null
  changed: boolean
  /** The gateway's own sentence: until when, and that guests see it within a minute. */
  said: string
}

/** r112 menu-g1: mark a line of the current menu sold out for today, or put it back. Any member. */
export async function setMenuLineSoldOut(restaurantId: string, menuItemId: string, soldOut: boolean): Promise<SoldOutReply> {
  const response = await apiClient.patch<SoldOutReply>(`/menu-versions/${restaurantId}/items/${menuItemId}/sold-out`, { soldOut })
  return response.data
}

export async function discardMenuItem(
  restaurantId: string,
  menuItemId: string
): Promise<{ menuItemId: string; status: 'discarded' }> {
  const response = await apiClient.patch<{ menuItemId: string; status: 'discarded' }>(
    `/menus/${restaurantId}/items/${menuItemId}/discard`,
    {}
  )
  return response.data
}

/**
 * The lines taken off the current menu (owner or manager), names only, so the way back
 * survives a reload. A failed read throws; it is never an empty list (r110 menu-4).
 */
export async function listDiscardedMenuLines(
  restaurantId: string
): Promise<{ lines: Array<{ id: string; name: string }>; truncated: boolean }> {
  const response = await apiClient.get<{ lines: Array<{ id: string; name: string }>; truncated: boolean }>(
    `/menus/${restaurantId}/discarded`
  )
  return response.data
}

/**
 * Puts a discarded line back on the current menu (owner or manager). Writes only the
 * line's status: the house's sale state is not touched. A failed call throws with the
 * gateway's words (409 when the menu is no longer current).
 */
export async function restoreMenuItem(
  restaurantId: string,
  menuItemId: string
): Promise<{ menuItemId: string; status: 'approved' }> {
  const response = await apiClient.patch<{ menuItemId: string; status: 'approved' }>(
    `/menus/${restaurantId}/items/${menuItemId}/restore`,
    {}
  )
  return response.data
}

/**
 * The person's setup record, or `null` when they have none. The gateway answers
 * a person with no record 200 with an empty body (it was a 404, logged by the
 * browser on every page's cold load); an older gateway's 404 still reads as
 * `null`, so either gateway gives the same answer here.
 */
export async function getOnboardingProgress(): Promise<OnboardingProgress | null> {
  try {
    const response = await apiClient.get<OnboardingProgress | '' | null>('/onboarding/progress')
    return response.data || null
  } catch (error: any) {
    if (error?.response?.status === 404) return null
    throw error
  }
}

export async function updateOnboardingProgress(
  update: Partial<OnboardingProgress>
): Promise<void> {
  await apiClient.patch('/onboarding/progress', update)
}

export async function getVendorEmail(): Promise<{ address: string | null }> {
  const response = await apiClient.get<{ address: string | null }>('/onboarding/vendor-email')
  return response.data
}

export async function setDefaultThreshold(
  thresholdMin: number
): Promise<{ default_threshold_min: number; threshold_configured: true }> {
  const restaurantId = getActiveRestaurantId()
  const response = await apiClient.patch('/onboarding/threshold', { restaurantId, thresholdMin })
  return response.data
}

// ── Menu versions (ADR 0193; founder, 2026-09-21) ─────────────────────────

export interface MenuPerson {
  userId: string
  name: string | null
}

/** One kept menu. Fields a legacy menu never recorded are null, never a guess. */
export interface MenuVersion {
  menuId: string
  name: string | null
  status: 'active' | 'draft' | 'archived' | string
  current: boolean
  cadence: MenuCadence | null
  menuDate: string | null
  menuDatePrecision: 'day' | 'month' | null
  sourceMethod: 'scan' | 'csv' | 'manual' | null
  source: { kept: boolean; mime: string | null; bytes: number | null; failure: string | null }
  linesExtracted: number | null
  /** null = read before warnings were recorded; [] = none of the four kinds happened. */
  readWarnings?: MenuReadWarning[] | null
  /** Where its read stands; absent from an older gateway = done. */
  readState?: 'reading' | 'done' | 'failed'
  readFailure?: string | null
  extractedAt: string | null
  extractedBy: MenuPerson | null
  madeCurrentAt: string | null
  madeCurrentBy: MenuPerson | null
  retiredAt: string | null
  retiredBy: MenuPerson | null
  createdAt: string | null
  /** The host of the link it was read from (r114 menu-g1); null or absent = not read from a link. */
  sourceHost?: string | null
}

export interface MenuVersions {
  current: MenuVersion | null
  lastUsed: MenuVersion | null
  versions: MenuVersion[]
  /** false = who read or chose these menus could not be named (the reason says why). */
  namesReadable?: boolean
  namesReason?: string | null
  /** The house's IANA zone its menu dates are said in; null = none (the reason says why). Absent on an older gateway. */
  timezone?: string | null
  timezoneReason?: string | null
  /** Whether the current menu is due for a newer read by its own cadence; null or absent = nothing to say. */
  due?: { state: 'ok' | 'due' | 'overdue'; cadence: 'weekly' | 'monthly' | 'quarterly' | 'yearly'; daysSince: number } | null
  /** Failed reads taken off the list, newest taken off first: each can be put back. Absent on an older gateway. */
  takenOff?: MenuVersion[]
}

/** A kind a price lock held, and the lock (ADR 0193 round 3). */
export interface HeldKind {
  kind: 'bottle' | 'glass'
  lockId: string
  lockedPrice: number | null
  lockedBy: string | null
  lockedAt: string | null
}

export interface MakeCurrentResult {
  outcome: 'made_current' | 'already_current'
  menuId: string
  previousMenuIds: string[]
  /** The moment of the choice: every price this menu set is dated by it. */
  madeCurrentAt?: string | null
  lines: number
  /** Lines per outcome. The page prints every key it receives, a key it does not know included. */
  priceSync: Record<string, number>
  flagged: number
  failed: Array<{ menuItemId: string; name: string; error: string }>
  /** Every kind a lock held, named (never only counted). */
  held?: Array<HeldKind & { menuItemId: string; name: string }>
  /** Locked wines that came back with this menu. */
  returned?: Array<{ menuItemId: string; name: string }>
}

/** What choosing a menu WOULD do, per line and per kind (ADR 0193 round 3, L13). */
export type PlanResult =
  | 'change'
  | 'unchanged'
  | 'held_by_lock'
  | 'blank_kept'
  | 'blank_never_priced'
  | 'not_linked'
  | 'new_wine'

export interface PlanPerson {
  userId: string | null
  name: string | null
}

export interface PlanKind {
  kind: 'bottle' | 'glass'
  menuPrice: number | null
  housePrice: number | null
  result: PlanResult
  /** `cleared`: that change took the price away. Absent on an older gateway. */
  lastSet: { by: PlanPerson; at: string | null; source: string | null; cleared?: boolean } | null
  /**
   * A person set this wine's price (by hand, or by accepting advice) after
   * this menu was read. The founder, 2026-09-21: "The menu sets it, locks
   * keep" -- the menu replaces it, and the plan lists it first with a Keep.
   * Optional only for an older gateway; absent reads as false.
   */
  setAfterRead?: boolean
  lock: { lockId: string; lockedPrice: number; lockedBy: PlanPerson; lockedAt: string } | null
  /**
   * r109 menu-g4: the margin at the house price now and at this menu's,
   * against the house's target (gateway plan-margin.ts). Null for anyone but
   * an owner or a manager; absent from an older gateway.
   */
  margin?: PlanKindMargin | null
}

/** The advice rule's state at one price (gateway margin-to-target.ts AdviceState). */
export type MarginState = 'no_target' | 'pour_unconfirmed' | 'no_price' | 'no_cost' | 'on_target' | 'raise' | 'lower'

export interface PlanKindMargin {
  atHouseNow: { marginPct: number | null; state: MarginState }
  atThisMenu: { marginPct: number | null; state: MarginState }
  /** The house's target for this kind, in percent; null when none is set. */
  targetPct: number | null
}

export interface PlanLine {
  menuItemId: string
  name: string
  /** The line's section (red, cocktail, beer…). Absent from a gateway older than the field. */
  category?: string | null
  producer: string | null
  vintage: string | null
  wineLibraryId: string | null
  inventoryId: string | null
  house: { wineName: string | null; vintage: number | null; active: boolean } | null
  bottle: PlanKind
  glass: PlanKind
  flag: 'blank_kept_last_known' | 'blank_no_house_price' | null
  returned: boolean
  vintageMismatch: boolean
}

/** r115 menu-g1: one price that looks misread (price-misread.ts in the gateway). */
export interface MisreadPrice {
  /** The plan row's line, for a wine; null for a dish. */
  menuItemId: string | null
  name: string
  section: string | null
  line: 'wine' | 'dish'
  kind: 'bottle' | 'glass'
  /** What this menu reads, integer minor units. */
  menuMinor: number
  /** The house's price now (a wine) or the current menu's (a dish), integer minor units. */
  baseMinor: number
  how: 'decimal' | 'far'
  /** 10, 100 or 1000 for a decimal slip; null when far. */
  factor: number | null
  /** Larger over smaller, one decimal place. */
  times: number
  /** The menu reads lower than the price it is held against. */
  lower: boolean
}

export interface MenuPlan {
  menuId: string
  current: boolean
  /** r109 menu-g4: why an owner's or manager's margins are not shown (costs not readable); null otherwise. */
  marginReason?: string | null
  /** When this menu was read; null when it is not recorded. Optional only for an older gateway. */
  readAt?: string | null
  /** The house's IANA zone the plan's dates are said in; null = none (the reason says why). */
  timezone?: string | null
  timezoneReason?: string | null
  generatedAt: string
  /** make-current requires it, and refuses (409) when the plan changed since. */
  fingerprint: string
  lines: PlanLine[]
  counts: Record<PlanResult, number>
  dormantLocks: Array<{
    lockId: string
    inventoryId: string
    kind: 'bottle' | 'glass'
    lockedPrice: number
    lockedBy: PlanPerson
    lockedAt: string
    wineName: string | null
    active: boolean | null
  }>
  namesReadable: boolean
  namesReason: string | null
  /**
   * Lines set aside as kitchen lines: they stay on the menu and are carried
   * nowhere (no wine, price or stock). Optional only for an older gateway.
   */
  kitchenLines?: Array<{ menuItemId: string; name: string }>
  /**
   * What this menu changes for the dishes against the menu it replaces (r111
   * menu-g2). Prices in integer minor units. Said only, never part of the
   * fingerprint. Null when no menu is replaced; absent from an older gateway.
   */
  kitchenChanges?: {
    changed: Array<{
      name: string
      section: string | null
      priceKind: 'bottle' | 'glass'
      wasMinor: number | null
      nowMinor: number | null
      how: 'moved' | 'now_priced' | 'no_longer_priced'
    }>
    added: Array<{ name: string; section: string | null }>
    gone: Array<{ name: string; section: string | null }>
    notCompared: Array<{ name: string; section: string | null; why: 'twice' | 'other_money' }>
  } | null
  /**
   * r115 menu-g1: prices on this menu that look misread (a decimal point read in
   * the wrong place, or 3 times or more away). Prices in integer minor units. Said
   * first, never part of the fingerprint, never a refusal. Absent from an older gateway.
   */
  misread?: MisreadPrice[]
  /**
   * Wines on the menu being replaced that this menu does not carry ("not on this
   * file"). Shown only: choosing the menu leaves their price, row and locks as
   * they are (ADR 0193 L12). Optional only for an older gateway.
   */
  notOnThisFile?: Array<{
    menuItemId: string
    name: string
    producer: string | null
    vintage: string | null
    wineLibraryId: string | null
    inventoryId: string | null
    bottle: number | null
    glass: number | null
    locked: Array<'bottle' | 'glass'>
    /** False when the house deleted or set inactive its row; null with no row. Optional for an older gateway. */
    active?: boolean | null
  }>
}

/**
 * r115 menu-g2: a kept menu as a guest would see it once it is made current
 * (state always 'ready', the house's held locks applied). Any member of the
 * house. 404 for a menu that is not this house's. Nothing is written.
 */
export async function getMenuGuestPreview(menuId: string): Promise<GuestMenu> {
  const response = await apiClient.get<GuestMenu>(`/menu-versions/${menuId}/guest-preview`)
  return response.data
}

/** What choosing this menu would do. Nothing is written. A failed read throws. */
export async function getMenuPlan(menuId: string): Promise<MenuPlan> {
  const response = await apiClient.get<MenuPlan>(`/menu-versions/${menuId}/plan`)
  return response.data
}

/** What a menu changed from the one it replaced (r111 menu-g5). `diff` is null when it is not the current menu or replaced none. */
export interface MenuChanges {
  since: string | null
  diff: NonNullable<MenuPlan['kitchenChanges']> | null
}

/** What the current menu changed. A failed read throws. */
export async function getMenuChanges(menuId: string): Promise<MenuChanges> {
  const response = await apiClient.get<MenuChanges>(`/menu-versions/${menuId}/changes`)
  return response.data
}

/** Every menu this house has read (the house comes from the token). A failed read throws. */
export async function listMenuVersions(): Promise<MenuVersions> {
  const response = await apiClient.get<MenuVersions>('/menu-versions')
  return response.data
}

/** Where the re-read of a draft's missed pages stands (r114, `GET /menu-versions/:menuId/read-pages`). */
export interface MenuReread {
  menuId: string
  state: 'reading' | 'done' | 'failed' | 'none'
  /** The page ranges a re-read would read now. */
  missed: Array<{ first: number; last: number }>
  /** Missed-page warnings that name no page, so cannot be re-read by page. */
  unranged: number
  outcome: { at: string | null; pages: Array<{ first: number; last: number }>; added: number; same: number; failure: string | null } | null
}

/** Read a draft's missed pages again, into the same draft (owner or manager). Runs on the server; poll `getMenuReread`. */
export async function rereadMenuPages(menuId: string): Promise<MenuReread> {
  const response = await apiClient.post<MenuReread>(`/menu-versions/${menuId}/read-pages`)
  return response.data
}

export async function getMenuReread(menuId: string): Promise<MenuReread> {
  const response = await apiClient.get<MenuReread>(`/menu-versions/${menuId}/read-pages`)
  return response.data
}

/** A five-minute link to a kept menu's source file. 404 (with why) when none was kept. */
export async function getMenuSourceUrl(
  menuId: string
): Promise<{ url: string; expiresInSeconds: number; mime: string | null }> {
  const response = await apiClient.get(`/menu-versions/${menuId}/source`)
  return response.data
}

/**
 * Make a kept menu the current one, naming the plan the person was shown.
 * Owner or manager; the gateway refuses anyone else (403), a missing
 * fingerprint (400) and a plan that changed since it was shown (409).
 */
/**
 * Making a menu current carries its prices inside the one call, and a long menu
 * can take minutes; the shared client gives up at 30 s while the gateway goes on
 * carrying (r102 menu-func-2). Named on its own, not borrowed from the read's
 * timeout: the background read (#1889) removes that one.
 */
export const MAKE_CURRENT_TIMEOUT_MS = 10 * 60 * 1000

export async function makeMenuCurrent(menuId: string, fingerprint: string): Promise<MakeCurrentResult> {
  // The carry runs inside this call and can take minutes on a long menu.
  const response = await apiClient.post<MakeCurrentResult>(
    `/menu-versions/${menuId}/make-current`,
    { fingerprint },
    { timeout: MAKE_CURRENT_TIMEOUT_MS }
  )
  return response.data
}

/** What `POST /menu-versions/:menuId/reprice` answers (r108 menu-g9). */
export interface RepriceResult {
  /** The NEW draft: the current menu is not touched. */
  menuId: string
  name: string
  changed: number
  unchanged: number
  /** Lines whose price the menu holds in another money, copied as they are. */
  heldOtherMoney: number
}

/**
 * Move the current menu's prices by a percent into a new draft (r108 menu-g9).
 * Owner or manager; the house's prices move only when that draft is made
 * current through its plan. `sections` omitted moves every section.
 */
export async function repriceMenu(
  menuId: string,
  body: { percent: number; roundTo: number; sections?: string[] },
): Promise<RepriceResult> {
  const response = await apiClient.post<RepriceResult>(`/menu-versions/${menuId}/reprice`, body)
  return response.data
}

/** What `POST /menu-versions/:menuId/draft` answers (r109 menu-g5). */
export interface MenuDraftCopy {
  /** The NEW draft: the current menu is not touched. */
  menuId: string
  name: string
  lines: number
  /** The copy moment; the draft's plan lists first every price a person set after it. */
  copiedAt: string
  /** The house's zone, for saying that moment on its clock; null when not recorded. */
  timezone: string | null
}

/** Copy the current menu as it is into a new draft to edit (r109 menu-g5). Owner or manager. */
export async function copyMenuIntoDraft(menuId: string): Promise<MenuDraftCopy> {
  const response = await apiClient.post<MenuDraftCopy>(`/menu-versions/${menuId}/draft`)
  return response.data
}

/** One kept menu and its lines (`GET /menu-versions/:menuId`). */
export async function getKeptMenu(menuId: string): Promise<{ items: MenuLine[] }> {
  const response = await apiClient.get<{ items: MenuLine[] }>(`/menu-versions/${menuId}`)
  return response.data
}

/** What POST /menu-versions/:id/replace-sections made (r111 menu-g4): a NEW draft; nothing current is touched. */
export interface ReplaceSectionsResult {
  menuId: string
  name: string
  /** Lines in the new draft. */
  lines: number
  /** The sections replaced, as the person chose them. */
  replaced: string[]
}

/**
 * A new draft: the current menu without the chosen sections, plus every line
 * of the kept read `menuId`. Owner or manager only; it becomes current only
 * through the plan.
 */
export async function replaceSections(menuId: string, sections: string[]): Promise<ReplaceSectionsResult> {
  const response = await apiClient.post<ReplaceSectionsResult>(`/menu-versions/${menuId}/replace-sections`, { sections })
  return response.data
}

/**
 * Take a failed read off the kept list (r105 menu-6). Owner or manager; the
 * gateway retires the read (the file is kept), refuses anyone else (403) and
 * any read that did not fail (409).
 */
export async function removeFailedRead(menuId: string): Promise<{ menuId: string; removed: true }> {
  const response = await apiClient.post<{ menuId: string; removed: true }>(`/menu-versions/${menuId}/remove`)
  return response.data
}

/**
 * Check a kept menu's page again (r114 menu-g1, owner or manager). The gateway fetches the link the menu
 * remembers; the same text answers `reopened` (nothing new kept, nothing billed), a changed page answers
 * `reading` with the new draft's id. 409 = the menu was not read from a link.
 */
export async function readLinkAgain(menuId: string): Promise<MenuImportResult & { reading?: true }> {
  const response = await apiClient.post<MenuImportResult & { reading?: true }>(`/menu-versions/${menuId}/read-link-again`)
  return response.data
}

/** Puts a failed read that was taken off the kept list back (owner or manager). */
export async function restoreFailedRead(menuId: string): Promise<{ menuId: string; restored: true }> {
  const response = await apiClient.post<{ menuId: string; restored: true }>(`/menu-versions/${menuId}/restore`)
  return response.data
}

/**
 * The current menu as a sheet (kind 'export'), or a blank one to fill ('sample'): the file
 * the menu reader accepts (menu r104 g3). Owner or manager; a failed call throws with the gateway's words.
 */
export async function getMenuSheet(kind: 'export' | 'sample'): Promise<string> {
  const restaurantId = getActiveRestaurantId()
  const { data } = await apiClient.get<string>(`/menus/${restaurantId}/${kind}.csv`, {
    responseType: 'text',
    // The body is the file, not JSON: never let the client try to parse it.
    transformResponse: [(raw: unknown) => raw],
  })
  if (typeof data !== 'string') throw new Error('the gateway answered without the file')
  return data
}

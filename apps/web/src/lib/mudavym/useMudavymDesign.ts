/**
 * Per-page gate for the Mudavym redesign.
 *
 * Precedence, checked in order:
 *
 * 1. `localStorage["mudavym.design.<page>"]` — per-browser dev/QA override so
 *    a designer can flip one page on this machine only. `"1" | "true" | "on"`
 *    forces the new design, `"0" | "false" | "off"` forces legacy — this is
 *    the ONLY way to see legacy on a `LIVE_PAGES` page, and it stays QA-only:
 *    it never reaches another browser or another house. Anything else (or
 *    absence) falls through. [2026-09-28 cutover: a PageGate with no `legacy` renders `next` under "0" too — PageGate.tsx `legacy`.]
 * 2. `LIVE_PAGES` — ADR 0149 row 36 (2026-09-17, "16 locked pages"). These
 *    keys resolve to the Mudavym design for every house, in code, regardless
 *    of the `restaurant_feature_flags` row: no flag request is spent, a
 *    missing row and an explicit `false` column both mean the same thing.
 *    This is a go-live, not a redesign of the precedence — the flag columns
 *    are untouched and unread for these pages; nothing here writes to the
 *    database.
 * 3. The per-restaurant feature flag `mudavym_design_<page>` via the existing
 *    flag API (`settingsApi.checkFeatureFlag` → POST
 *    `/settings/feature-flags/check`), for every page NOT in `LIVE_PAGES`.
 *    The gateway's registry
 *    (apps/api-gateway/src/settings/feature-flag-registry.ts) returns
 *    `{ enabled: false, active: false }` for any flag no code reads, so an
 *    unregistered page is safely OFF — a page team turns its flag real by
 *    adding it to ACTIVE_FEATURE_FLAGS with a `readBy` pointing at their
 *    PageGate call site. Registering the switch in Settings is the page
 *    team's job, not this hook's.
 * 4. Default: `false` — legacy renders while the check is in flight or when
 *    no restaurant is active. The gate must never flash the new design at
 *    someone who is not meant to see it.
 */

import { useContext, useEffect, useState } from 'react';
import { AuthContext } from '../../contexts/AuthContext';
import { settingsApi } from '../../services/api/settings';
import { clearFlagSeeds, readSeed, writeSeed } from './flagSeed';

/**
 * Pages enrolled in the Mudavym redesign. Page teams: append your page here
 * (this array is the source of the `MudavymPage` type, so the hook and
 * PageGate accept it immediately) and register `mudavym_design_<page>` in the
 * gateway's ACTIVE_FEATURE_FLAGS with a `readBy` pointing at your PageGate.
 */
export const MUDAVYM_PAGES = [
  'dashboard',
  'orders',
  'receiving',
  'receiving_door',
  'providers',
  'communications',
  'team',
  'inventory',
  'receipts',
  'documents_reports',
  'reports',
  'notifications',
  'recommendations',
  'calendar',
  'settings',
  'profile',
  'cellar',
  // Not a redesign of a shipping page: `/connections` is a NEW route (ADR
  // 0114). With the flag off the route redirects to `/profile` and the nav
  // entry is absent, so OFF means "this surface does not exist here" rather
  // than "the old design".
  'connections',
  // ADR 0104 D12 slice 2 — the canonical document at /documents/:id. OFF by
  // default like every other page here; the gate's `legacy` branch redirects
  // to /receipts, which is this view's other face.
  'document',
  // ADR 0133 (2026-09-06), new-pages wave. `/logs` only — the other nine
  // pages that ADR covers are not part of this addition; see the migration
  // 20260912080000's own note for why they arrive separately.
  'logs',
  // ADR 0113/0143/0144 + sketch 121. `/get-started`'s flyleaf-and-contents
  // book. Flag off, `legacy` is today's GetStarted — unchanged, not a
  // redirect, because it is still the real onboarding path for every house
  // until this one is turned on. Held back from LIVE_PAGES.
  'arrival',
  // ADR 0315's 2026-10-30 amendment (founder: "New dark flag, port, flip").
  // `inventory` is in LIVE_PAGES, so its gate always draws `next`; this key
  // chooses WHICH page that is — InventoryNext when ON, the command page when
  // OFF (pages/inventory/next/InventoryRoute.tsx). Held back from LIVE_PAGES;
  // on for every house since 2026-10-31; new houses' rows default ON (#704).
  'inventory_next',
  // ADR 0143: one desk and one switch, including the old health bookmark.
  // [2026-09-25: live for every house in code — see LIVE_PAGES below.]
  'admin',
  // Not a page: the app SHELL (sketch 119 direction D, the founder's pick of
  // 2026-09-21; ADR 0149 row 5). `DashboardLayout` reads this gate and renders
  // `HouseShell` — rooms rail, house header, counter, the phone's four doors —
  // around whatever page is routed, legacy or rebuilt. Off, the legacy
  // Sidebar layout renders byte-for-byte. Column added by 20260921114300.
  // [2026-09-25: live for every house in code — see LIVE_PAGES below; "off"
  // is now reachable only through the browser's QA override.]
  'shell',
  // ADR 0160 §111 / ADR 0149 row 52 (2026-09-21). `/help` resolves on for
  // every house in code — see LIVE_PAGES below — so it carries no
  // `mudavym_design_help` ACTIVE registry entry; enrolling it here is still
  // required, since MUDAVYM_PAGES is the source of the `MudavymPage` type
  // PageGate, HouseHeader and PAGE_NAMES all key off.
  'help',
  // ADR 0160 sec110 item 7 (2026-09-17). A NEW route with no legacy
  // counterpart, same posture as `connections` above: `legacy` is a redirect
  // to `/cellar`, never a real fallback page. Live with the cellar (below);
  // no `mudavym_design_menu` column exists or is needed.
  'menu',
  // ADR 0144 -- the /authorize consent page. Enrolled after the 2026-09-17
  // go-live, so NOT in LIVE_PAGES: flag-gated, OFF by default (20260922220200).
  // [2026-09-25: superseded — now in LIVE_PAGES, live for every house in
  // code; the 20260922220200 column stays, unread.]
  'authorize_integration',
  // ADR 0160 §113 / ADR 0165 (2026-09-25). `/promotions`, sketch 113
  // direction B with C's density. Held back from LIVE_PAGES: flag-gated on
  // `mudavym_design_promotions`, OFF by default (20261015000000), `legacy`
  // is today's three-tab Promotions page, unchanged. Dark until the founder
  // turns it on — the two drawings ADR 0160 still owes (the bundle shape,
  // B's sized boxes at C's 10+ density) are sketch 124, not built.
  // [CORRECTED 2026-09-27, ADR 0149 row 54: both halves are stale. Sketch 124
  // was answered (A · The Band, the tray) and built on PR #474 — ADR 0160
  // §113's "ANSWERED and BUILT 2026-09-25" bracket, CLAIMS
  // `PROMOTIONS-BAND-AND-TRAY-BUILT`. And `promotions` is no longer held back:
  // founder item 53 (2026-09-25, round 8, "Live in code at cutover
  // (Recommended)") put it in LIVE_PAGES below, live for every house in code;
  // the 20261015000000 column stays, unread.]
  'promotions',
  // ADR 0160 §112 (/vendor-prices). Flag-gated, OFF by default, NOT in
  // LIVE_PAGES — the founder flips it per house (column: 20261022000000).
  // [CORRECTED 2026-09-27, ADR 0149 row 54: now in LIVE_PAGES, live for every
  // house in code — founder item 53 ("Live in code at cutover
  // (Recommended)"), which supersedes the per-house flip. Its precondition
  // (ADR 0160 §112, answer 30: fork 6(a)'s provenance lands first) is PR
  // #482, merged. The 20261022000000 column stays, unread.]
  'vendor_prices',
  // ADR 0145 `/ask` (2026-09-25 amendment): live in code from day one (Q2); no
  // column exists. `legacy` is the retired /sommelier chat, until the cutover.
  'ask',
] as const;

export type MudavymPage = (typeof MUDAVYM_PAGES)[number];

/**
 * ADR 0149 row 36 (founder, 2026-09-17): "16 locked pages" — resolves to the
 * Mudavym design for every house, in code, with no `restaurant_feature_flags`
 * read and no database write. `receiving` is the receiving DESK (the flagged
 * list/history page, route `/receiving`) — distinct from `receiving_door`,
 * which IS live. `settings` joined 2026-09-19 after its sketch review cleared
 * (ADR 0160 "109 — settings · A, the interview"; PR #419) — same code-side
 * always-on as the original sixteen, still no database write. `help` joined
 * 2026-09-21 (ADR 0149 row 52 / PR #413) the same way. `cellar` and `menu`
 * joined with the cellar lane's merge (prior cellar ruling).
 *
 * [2026-09-25, ADR 0149 row 36's bracket: `shell`, `admin` and
 * `authorize_integration` joined, on the founder's 2026-09-22 page-gap answers
 * Q2 ("I want all locked pages to be live (production)") and Q4 ("turn on for
 * every house the instant each PR merges — no staged single-house rollout").
 * Before this, a 2026-09-25 production read found `shell` and `admin` ON for
 * all 14 existing houses, but a house created later got the legacy shell and
 * admin because both columns default to false; in code it no longer matters
 * which row a house has, or whether it has one. Their three columns stay,
 * unread (ADR 0149 never deletes a column).]
 *
 * [2026-09-25, ADR 0145's 2026-09-25 amendment: `ask` joined on the same Q2.]
 *
 * [2026-09-25, lane W3-recs, ADR 0160 §108's round-5 bracket:
 * `recommendations` joined — 25 keys, with `ask`. §108 held it dark "pending
 * sketch 122"; the founder picked sketch 122 direction B and answered its
 * questions 2-10 the same day, so the same Q2/Q4 rule applies. Its column
 * stays, unread.]
 *
 * [2026-09-26, lane W4-promos-filters, PR #474, ADR 0160 §113's round-6
 * bracket: `promotions` stays held back, flag-gated on
 * `mudavym_design_promotions` — dark until the founder turns it on.
 * `MUDAVYM_PAGES.length` is 28.]
 *
 * 24 keys [25 since the first bracket above]. Held back, still flag-gated:
 * `receiving`, `arrival` (the /get-started book, whose `legacy` slot is
 * the ADR 0213 plan of record — OFF until deliberately flipped)
 * [`recommendations` was the third until the first bracket above] and
 * `promotions` (since the second bracket above).
 * this is deliberately not "the rest" spelled
 * generically — `useMudavymDesign.test.tsx` asserts the two sets partition
 * `MUDAVYM_PAGES` exactly, so an addition to either without the other fails a
 * test rather than silently mis-routing a house.
 *
 * [merged 2026-09-27, PR #473 x main: `vendor_prices` (this PR) and `ask`
 * (ADR 0145 amendment) were independent additions at the same list position;
 * both are kept, so `MUDAVYM_PAGES.length` moves from 27 to 28.]
 *
 * [2026-09-27, ADR 0149 row 54 — this supersedes every "held back" sentence
 * above except `arrival`'s. `receiving` (the desk, route `/receiving`, not the
 * door) joined on the founder's 2026-09-22 page-gap Q2/Q4 — the same basis as
 * the 2026-09-25 bracket, not item 53 — its sketch review closed with
 * Approach 1 (#480); production had it ON for 1 of 14 houses (census J1).
 * `promotions` and `vendor_prices` joined on founder item 53 (2026-09-25,
 * round 8, "Live in code at cutover (Recommended)"; rejected "Promotions
 * only", "Keep both dark"): every house, existing or new. Their three columns
 * stay, unread. `MUDAVYM_PAGES.length` is 29 (the "28" above missed that
 * `promotions` and `vendor_prices` both landed); LIVE_PAGES is 28 keys; the
 * one page still held back, flag-gated, is `arrival`.]
 */
export const LIVE_PAGES: ReadonlySet<MudavymPage> = new Set<MudavymPage>([
  'dashboard',
  'orders',
  'receiving_door',
  'providers',
  'communications',
  'team',
  'inventory',
  'receipts',
  'documents_reports',
  'document',
  'reports',
  'calendar',
  'profile',
  'connections',
  'notifications',
  'logs',
  'settings',
  'help',
  'cellar',
  'menu',
  'shell',
  'admin',
  'authorize_integration',
  'ask',
  'recommendations',
  'receiving',
  'promotions',
  'vendor_prices',
]);

/** Same key the API client uses for the X-Restaurant-Id header (client.ts). */
const ACTIVE_RESTAURANT_KEY = 'activeRestaurantId';

export function overrideKeyFor(page: MudavymPage): string {
  return `mudavym.design.${page}`;
}

export function flagKeyFor(page: MudavymPage): string {
  return `mudavym_design_${page}`;
}

/** null = no override present; boolean = forced state. */
function readOverride(page: MudavymPage): boolean | null {
  try {
    const raw = window.localStorage.getItem(overrideKeyFor(page));
    if (raw === null) return null;
    const v = raw.trim().toLowerCase();
    if (v === '1' || v === 'true' || v === 'on') return true;
    if (v === '0' || v === 'false' || v === 'off') return false;
    return null;
  } catch {
    return null; // storage blocked — behave as if no override
  }
}

/**
 * One in-flight/settled promise per restaurant+flag for the session, so ten
 * gated components cost one request. Cleared by clearMudavymDesignCache().
 */
const flagCache = new Map<string, Promise<boolean | null>>();

/**
 * Held-back pages whose flag is ON for a house with no row (the gateway
 * registry's `defaultValue: true`; `inventory_next`, founder 2026-10-31
 * "Default ON"). For these a read that fails cannot mean OFF.
 */
const ON_BY_DEFAULT: ReadonlySet<MudavymPage> = new Set<MudavymPage>(['inventory_next']);

/** The house's answer for this flag; `null` when it could not be read. */
function readFlag(restaurantId: string, page: MudavymPage): Promise<boolean | null> {
  const key = `${restaurantId}:${flagKeyFor(page)}`;
  let cached = flagCache.get(key);
  if (!cached) {
    cached = settingsApi
      .checkFeatureFlag(restaurantId, flagKeyFor(page))
      .then((res) => {
        const enabled = res.active && res.enabled;
        writeSeed(restaurantId, page, enabled); // only a real answer is kept, never the failure fallback
        return enabled;
      })
      .catch(() => {
        // A failed read is not kept: the next mount asks again rather than
        // carrying one 429 for the whole session (inventory r28 audit, gap 5).
        flagCache.delete(key);
        return null;
      });
    flagCache.set(key, cached);
  }
  return cached;
}

/** network/API failure → legacy, never a broken page */
function fetchFlag(restaurantId: string, page: MudavymPage): Promise<boolean> {
  return readFlag(restaurantId, page).then((enabled) => enabled ?? false);
}

/** Test/dev helper, and the sign-out / house-switch wipe: forget cached flag results and seeds. */
export function clearMudavymDesignCache(): void {
  flagCache.clear();
  clearFlagSeeds();
}

function storedRestaurantId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_RESTAURANT_KEY);
  } catch {
    return null;
  }
}

/**
 * `true` → render the Mudavym design for this page; `false` → legacy.
 * See module doc for precedence. Usually consumed via `<PageGate/>`.
 */
export function useMudavymDesign(page: MudavymPage): boolean {
  const override = typeof window === 'undefined' ? null : readOverride(page);
  const live = LIVE_PAGES.has(page);
  // Reactive restaurant identity: a switch happens while gated pages stay
  // mounted, and reading localStorage inside the effect alone would leave the
  // previous restaurant's flag verdict rendering for the new one (Opus
  // review 2026-08-31). The context is consumed optionally — a gate must
  // degrade to the localStorage fallback outside an AuthProvider (tests,
  // isolated mounts), never crash the page it wraps. Read unconditionally
  // (not only for held-back pages) so hook order never depends on `live`.
  const activeRestaurantId = useContext(AuthContext)?.activeRestaurantId ?? null;
  const seedHouse = activeRestaurantId ?? storedRestaurantId();
  const [remote, setRemote] = useState(() => (live ? false : readSeed(seedHouse, page) ?? false));

  useEffect(() => {
    if (override !== null) return; // overridden — don't spend the request
    if (live) return; // LIVE_PAGES resolves in code — no flag row to fetch
    let cancelled = false;
    // never carry one restaurant's verdict into another's: start from THIS house's seed, or off
    setRemote(readSeed(activeRestaurantId ?? storedRestaurantId(), page) ?? false);
    let restaurantId: string | null = activeRestaurantId ?? null;
    if (!restaurantId) {
      try {
        restaurantId = window.localStorage.getItem(ACTIVE_RESTAURANT_KEY);
      } catch {
        restaurantId = null;
      }
    }
    if (!restaurantId) {
      return;
    }
    fetchFlag(restaurantId, page).then((enabled) => {
      if (!cancelled) setRemote(enabled);
    });
    return () => {
      cancelled = true;
    };
  }, [page, override, live, activeRestaurantId]);

  if (override !== null) return override;
  return live || remote;
}

/**
 * `useMudavymDesign` with the wait made visible: `null` while a held-back
 * page's flag is still being read, then the same verdict. For a caller that
 * chooses between two whole pages (`InventoryRoute`), where drawing the OFF
 * side first would start its reads and consume its deep links before the
 * ON side replaced it. A missing house, an override and LIVE_PAGES answer at
 * once. A failed read keeps the house's last answer when there is one, else the
 * flag's default: `true` for an ON_BY_DEFAULT page, `false` for the rest. So a
 * 429 no longer hands a house the command page in silence (#1404).
 */
export function useMudavymDesignVerdict(page: MudavymPage): boolean | null {
  const override = typeof window === 'undefined' ? null : readOverride(page);
  const live = LIVE_PAGES.has(page);
  const auth = useContext(AuthContext);
  const activeRestaurantId = auth?.activeRestaurantId ?? null;
  let restaurantId: string | null = activeRestaurantId;
  if (!restaurantId && typeof window !== 'undefined') {
    try {
      restaurantId = window.localStorage.getItem(ACTIVE_RESTAURANT_KEY);
    } catch {
      restaurantId = null;
    }
  }
  // A session whose token already names its house (ADR 0164) has one before
  // the branch list lands and sets `activeRestaurantId`. Reading "no house" in
  // that gap drew the command page for a moment on a fresh load: its eight
  // reads went out, were dropped, and InventoryNext asked for them again.
  if (!restaurantId) restaurantId = auth?.user?.restaurantId || null;
  const asked = override === null && !live && restaurantId ? `${restaurantId}:${page}` : null;
  const [answer, setAnswer] = useState<{ asked: string; enabled: boolean } | null>(null);

  useEffect(() => {
    if (!asked || !restaurantId) return;
    let cancelled = false;
    readFlag(restaurantId, page).then((read) => {
      if (cancelled) return;
      setAnswer({ asked, enabled: read ?? readSeed(restaurantId, page) ?? ON_BY_DEFAULT.has(page) });
    });
    return () => {
      cancelled = true;
    };
  }, [asked, restaurantId, page]);

  if (override !== null) return override;
  if (live) return true;
  if (!asked) return auth?.loading ? null : false;
  if (answer && answer.asked === asked) return answer.enabled;
  return readSeed(restaurantId, page); // the last answer for this house, until the read lands (null: none, wait)
}

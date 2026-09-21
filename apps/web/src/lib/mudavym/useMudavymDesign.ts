/**
 * Per-page gate for the Mudavym redesign.
 *
 * Precedence, checked in order:
 *
 * 1. `localStorage["mudavym.design.<page>"]` — per-browser dev override so a
 *    designer can flip one page on this machine only. `"1" | "true" | "on"`
 *    forces the new design, `"0" | "false" | "off"` forces legacy. Anything
 *    else (or absence) falls through.
 * 2. The per-restaurant feature flag `mudavym_design_<page>` via the existing
 *    flag API (`settingsApi.checkFeatureFlag` → POST
 *    `/settings/feature-flags/check`). The gateway's registry
 *    (apps/api-gateway/src/settings/feature-flag-registry.ts) returns
 *    `{ enabled: false, active: false }` for any flag no code reads, so an
 *    unregistered page is safely OFF — a page team turns its flag real by
 *    adding it to ACTIVE_FEATURE_FLAGS with a `readBy` pointing at their
 *    PageGate call site. Registering the switch in Settings is the page
 *    team's job, not this hook's.
 * 3. Default: `false` — legacy renders while the check is in flight or when
 *    no restaurant is active. The gate must never flash the new design at
 *    someone who is not meant to see it.
 */

import { useContext, useEffect, useState } from 'react';
import { AuthContext } from '../../contexts/AuthContext';
import { settingsApi } from '../../services/api/settings';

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
] as const;

export type MudavymPage = (typeof MUDAVYM_PAGES)[number];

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
const flagCache = new Map<string, Promise<boolean>>();

function fetchFlag(restaurantId: string, page: MudavymPage): Promise<boolean> {
  const key = `${restaurantId}:${flagKeyFor(page)}`;
  let cached = flagCache.get(key);
  if (!cached) {
    cached = settingsApi
      .checkFeatureFlag(restaurantId, flagKeyFor(page))
      .then((res) => res.active && res.enabled)
      .catch(() => false); // network/API failure → legacy, never a broken page
    flagCache.set(key, cached);
  }
  return cached;
}

/** Test/dev helper: forget cached flag results (e.g. after switching branch). */
export function clearMudavymDesignCache(): void {
  flagCache.clear();
}

/**
 * Pages that resolve to the Mudavym redesign for EVERY house, in code — no
 * `mudavym_design_<page>` flag read, no per-restaurant database row, no
 * migration (ADR 0149 row 36: "Mudavym resolves for every house in code ...
 * no database write"; row 36 named sixteen pages outright and held
 * `settings, cellar, recommendations and the receiving desk` for their sketch
 * review — settings cleared that review 2026-09-17 [ADR 0160, "109 — settings
 * · A, the interview, with two grafts"] and joins the set here).
 *
 * Precedence (added with `settings`, 2026-09-19 — the module doc's numbered
 * list above predates it and does not name this fork): a page named here
 * resolves to the new design for every house, in code, with no flag read at
 * all — checked after the `localStorage` override (module doc step 1) and
 * before the per-restaurant feature flag (module doc step 2). The override
 * still wins even over this set — a browser override always has the final
 * word, on this page or any other.
 *
 * `legacy` stays mounted in `PageGate`'s tree, byte for byte, until the
 * founder approves the deletion manifest — this only changes which branch of
 * `PageGate` renders. The `mudavym_design_<page>` registry entry for a page
 * in this set is no longer read (see the settings Features register, which
 * stops rendering it as a live switch for the same reason): a control this
 * hook ignores must not still look like it governs something (ADR 0020).
 *
 * This set is expected to grow from more than one lane at once as each
 * page's sketch review lands — a merge conflict here is two lanes each
 * adding their own page, not two lanes disagreeing; resolve by keeping both
 * entries.
 */
export const ALWAYS_ON_PAGES: ReadonlySet<MudavymPage> = new Set<MudavymPage>([
  'settings',
]);

/**
 * `true` → render the Mudavym design for this page; `false` → legacy.
 * See module doc for precedence. Usually consumed via `<PageGate/>`.
 */
export function useMudavymDesign(page: MudavymPage): boolean {
  const override = typeof window === 'undefined' ? null : readOverride(page);
  const alwaysOn = ALWAYS_ON_PAGES.has(page);
  // Reactive restaurant identity: a switch happens while gated pages stay
  // mounted, and reading localStorage inside the effect alone would leave the
  // previous restaurant's flag verdict rendering for the new one (Opus
  // review 2026-08-31). The context is consumed optionally — a gate must
  // degrade to the localStorage fallback outside an AuthProvider (tests,
  // isolated mounts), never crash the page it wraps.
  const activeRestaurantId = useContext(AuthContext)?.activeRestaurantId ?? null;
  const [remote, setRemote] = useState(false);

  useEffect(() => {
    if (override !== null) return; // overridden — don't spend the request
    if (alwaysOn) return; // resolved in code — nothing to fetch
    let cancelled = false;
    setRemote(false); // never carry one restaurant's verdict into another's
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
  }, [page, override, alwaysOn, activeRestaurantId]);

  if (override !== null) return override;
  if (alwaysOn) return true;
  return remote;
}

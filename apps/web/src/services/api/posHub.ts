import { apiClient, getActiveRestaurantId } from "./client";

export type ProviderTier =
  | "cloud"
  | "enterprise"
  | "partner_gated"
  | "regional_tr"
  | "universal";

export type AdapterStatus = "available" | "partial" | "scaffolded" | "planned";

export interface PosProviderMeta {
  key: string;
  name: string;
  tier: ProviderTier;
  status: AdapterStatus;
  region: "global" | "us" | "eu" | "tr";
  apiStyle: "rest" | "webhook" | "partner" | "file";
  authModel: "oauth2" | "api_key" | "partner_agreement" | "none";
  docsUrl?: string;
  notes?: string;
  capabilities: {
    checks: boolean;
    items: boolean;
    tables: boolean;
    employees: boolean;
    webhooks: boolean;
  };
}

export interface PosProvidersResponse {
  summary: {
    total: number;
    byTier: Record<string, number>;
    byStatus: Record<string, number>;
  };
  providers: PosProviderMeta[];
}

export interface PosStatusResponse {
  /**
   * True when the `pos_checks` read FAILED. `sources` is then null, not an
   * empty array — a dead read and a quiet integration are different answers
   * and must not render the same. ADR 0067.
   */
  unavailable?: boolean;
  totalChecks?: number | null;
  sources?: Array<{
    source: string;
    checks?: number;
    open?: number;
    latest?: string | null;
    providerName?: string;
  }> | null;
  [key: string]: unknown;
}

export async function getPosProviders(): Promise<PosProvidersResponse> {
  const { data } =
    await apiClient.get<PosProvidersResponse>("/pos-hub/providers");
  return data;
}

export async function getPosStatus(
  restaurantId?: string,
): Promise<PosStatusResponse> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error("No restaurant ID available");
  const { data } = await apiClient.get<PosStatusResponse>(
    `/pos-hub/status/${id}`,
  );
  return data;
}

// r114 onboarding-r114-g1: the house's own till key (owner only). The secret
// comes back once, from the mint; the read says only whether one exists.
export interface TillKeyState {
  exists: boolean;
  provider: string | null;
  createdAt: string | null;
  rotatedAt: string | null;
}
export interface MintedTillKey {
  provider: string;
  /** Under the gateway's /api/v1 base. */
  path: string;
  secret: string;
  rotated: boolean;
  signing: string;
}

export async function getTillKey(restaurantId: string): Promise<TillKeyState> {
  const { data } = await apiClient.get<TillKeyState>(`/pos-hub/keys/${restaurantId}`);
  return data;
}

export async function mintTillKey(restaurantId: string): Promise<MintedTillKey> {
  const { data } = await apiClient.post<MintedTillKey>(`/pos-hub/keys/${restaurantId}`);
  return data;
}

/** The webhook's full address: the gateway base this app already calls, then the path. */
export function tillWebhookUrl(path: string): string {
  return `${apiClient.defaults.baseURL ?? ""}${path}`;
}

// ===========================================================================
// The mapping surface (POS lens defects 1-2).
//
// Every route below has existed and worked on the gateway since the SimPOS
// testbed landed; none of them had a caller. The SPA reached exactly two
// pos-hub routes — `providers` and `status` — so a closed check queued its
// lines in `pos_unresolved_lines` and stayed there until someone worked the
// API by hand with curl. Measured on Sim Meyhouse: 44 checks, 99 lines, 39
// open queue rows, 0 bottles moved without manual intervention.
// ===========================================================================

/** `unmapped` = we do not know what the button is. `no_sale_volume` = we do, but not how much one sale removes. */
export type UnresolvedReason = "unmapped" | "no_sale_volume";

export interface UnresolvedLineGroup {
  source: string;
  external_item_id: string | null;
  item_name: string;
  reason: UnresolvedReason | string;
  mapped_inventory_id: string | null;
  occurrences: number;
  qty_total: number;
  revenue_total: number;
  first_seen: string | null;
  last_seen: string | null;
  line_ids: string[];
}

export interface UnresolvedLinesResponse {
  restaurant_id: string;
  summary: {
    open_lines: number;
    distinct_items: number;
    unmapped: number;
    no_sale_volume: number;
    qty_total: number;
    revenue_total: number;
    /** The read hit its cap: the counts are a floor, not a total. */
    truncated: boolean;
  };
  items: UnresolvedLineGroup[];
}

export interface PosMatchProposal {
  id: string;
  source: string;
  external_item_id: string;
  item_name: string;
  candidate_inventory_id: string | null;
  candidate_master_wine_id: string | null;
  confidence: number | null;
  match_method: string;
  status: string;
  created_at: string;
}

export interface PosItemMapping {
  id: string;
  source: string;
  external_item_id: string | null;
  item_name: string | null;
  is_wine: boolean;
  inventory_id: string | null;
  /** The dish this button sells (ADR 0412); absent on an older gateway. */
  dish_id?: string | null;
  master_wine_id: string | null;
  sale_unit: string | null;
  sale_volume_ml: number | null;
  updated_at: string | null;
}

export interface ApproveProposalAnswer {
  proposal_id: string;
  /** Open label — reporting only. Omitted means "not answered", never "bottle". */
  sale_unit?: string | null;
  /** The millilitres depletion actually reads (ADR 0011). */
  sale_volume_ml?: number | null;
}

export interface ApproveBatchResponse {
  requested: number;
  approved: number;
  failed: number;
  results: Array<{ proposal_id: string; ok: boolean; error?: string }>;
}

function requireRestaurant(restaurantId?: string): string {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error("No restaurant ID available");
  return id;
}

export async function getUnresolvedLines(
  restaurantId?: string,
): Promise<UnresolvedLinesResponse> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.get<UnresolvedLinesResponse>(
    `/pos-hub/unresolved/${id}`,
  );
  return data;
}

export async function getMatchProposals(
  restaurantId?: string,
  status = "pending",
): Promise<PosMatchProposal[]> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.get<PosMatchProposal[]>(
    `/pos-hub/catalog-match/${id}/proposals`,
    { params: { status } },
  );
  return data;
}

export async function getItemMappings(
  restaurantId?: string,
): Promise<PosItemMapping[]> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.get<PosItemMapping[]>(
    `/pos-hub/mappings/${id}`,
  );
  return data;
}

/** Pull the POS catalog and re-match it against inventory. */
export async function runCatalogMatch(
  restaurantId?: string,
  source = "simpos",
): Promise<{
  pulled: number;
  alreadyMapped: number;
  autoMapped: unknown[];
  proposed: unknown[];
}> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.post(`/pos-hub/catalog-match/${id}`, {
    source,
  });
  return data;
}

/**
 * Confirm identity AND sale unit in one step, for as many buttons as the owner
 * ticked. One request, not one per wine: the per-proposal route makes the
 * default 100-requests-per-60s limit a function of menu size.
 */
export async function approveProposals(
  items: ApproveProposalAnswer[],
  restaurantId?: string,
): Promise<ApproveBatchResponse> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.post<ApproveBatchResponse>(
    `/pos-hub/catalog-match/${id}/proposals/approve`,
    { items },
  );
  return data;
}

export async function rejectProposal(
  proposalId: string,
  restaurantId?: string,
): Promise<{ rejected: boolean }> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.post(
    `/pos-hub/catalog-match/${id}/proposals/${proposalId}/reject`,
    {},
  );
  return data;
}

/** Answer the sale unit for a mapping that already exists (the `no_sale_volume` queue). */
export async function setSaleUnits(
  items: Array<{
    mapping_id: string;
    sale_unit: "glass" | "bottle";
    /** null clears the saved volume, left out keeps it. */
    sale_volume_ml?: number | null;
  }>,
  restaurantId?: string,
): Promise<{
  results: Array<{ mapping_id: string; ok: boolean; error?: string }>;
}> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.post(`/pos-hub/mappings/${id}/sale-unit`, {
    items,
  });
  return data;
}

/**
 * r115 drinks-g1: how many serves of its drink recipe one sale of a till
 * button is (0.25 to 50 in quarter steps; null for 1). Owner or manager only;
 * the gateway refuses anyone else.
 */
export async function setServesPerSale(
  mappingId: string,
  servesPerSale: number | null,
  restaurantId?: string,
): Promise<{ id: string; servesPerSale: number | null; servesPerSaleFrom: string | null }> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.patch(
    `/pos-hub/mappings/${id}/${encodeURIComponent(mappingId)}/serves`,
    { serves_per_sale: servesPerSale },
  );
  return data;
}

/** Map a button straight onto an inventory row, unit and all — no proposal needed. */
export async function upsertMapping(
  mapping: {
    source?: string;
    external_item_id?: string;
    item_name?: string;
    is_wine: boolean;
    inventory_id?: string | null;
    /** A dish button (ADR 0412): send with is_wine false and no inventory_id. */
    dish_id?: string | null;
    master_wine_id?: string | null;
    sale_unit?: string | null;
    sale_volume_ml?: number | null;
  },
  restaurantId?: string,
): Promise<PosItemMapping> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.post<PosItemMapping>(
    `/pos-hub/mappings/${id}`,
    mapping,
  );
  return data;
}

/** What `POST /pos-hub/import/:restaurantId/history` answers (r109 onboarding g3). */
export interface TillHistoryAnswer {
  daysRead: number;
  salesSaved: number;
  rowsRead: number;
  refused: string[];
  refusedCount: number;
  netDropped: boolean;
  /** Rows whose net was written in another currency than the house's (left out, quantity kept). Absent on an older gateway. */
  netForeign?: string[];
  netForeignCount?: number;
  /** Days the till's own checks already hold: their history was not brought in. Absent on an older gateway. */
  daysHeldByChecks?: string[];
  daysHeldByChecksCount?: number;
  /** The gateway's own sentence for those days, or null when there are none. */
  daysHeldByChecksSaid?: string | null;
  stockMoved: false;
  fileRefused: string | null;
  errors: string[];
}

/**
 * The till's item-sales export, sent as text. Saved as past sales per day and
 * item, never as checks, and it moves no stock. Owner or manager only.
 */
export async function importTillHistory(
  restaurantId: string,
  csv: string,
): Promise<TillHistoryAnswer> {
  const { data } = await apiClient.post<TillHistoryAnswer>(
    `/pos-hub/import/${encodeURIComponent(restaurantId)}/history`,
    { csv },
  );
  return data;
}

/** One good's par, proposed from the till's past sales (r112 onboarding g1). */
export interface HistoryParProposal {
  inventoryId: string;
  name: string;
  /** Bottles sold per 7 days, one decimal. */
  soldPerWeek: number;
  proposedPar: number;
  currentPar: number | null;
  tillNames: string[];
}

export interface HistoryParProposals {
  /** D: days of till history the figures were read over. */
  days: number;
  firstDay: string | null;
  lastDay: string | null;
  /** The gateway's own sentence: "A week of what you sold over D days." or why none. */
  said: string;
  proposals: HistoryParProposal[];
  unmapped: Array<{ itemName: string; externalItemId: string }>;
  /**
   * r114 onboarding-r114-g5: when only the till item's sale unit is missing,
   * the line carries the mapping to answer and the good's sizes (null = not
   * set on the good).
   */
  noFigure: Array<{
    name: string;
    why: string;
    reason?: "sale_unit";
    mappingId?: string;
    itemName?: string;
    bottleMl?: number | null;
    pourMl?: number | null;
  }>;
}

/** Pars from the till's past sales, for the session's own house. Owner or manager only. */
export async function getHistoryParProposals(restaurantId: string): Promise<HistoryParProposals> {
  const { data } = await apiClient.get<HistoryParProposals>(
    `/pos-hub/history/${encodeURIComponent(restaurantId)}/par-proposals`,
  );
  return data;
}

/** "Keep these": the ticked pars, stamped as the house's own. */
export async function keepHistoryPars(
  restaurantId: string,
  items: Array<{ inventoryId: string; par: number }>,
): Promise<{ kept: number; failed: Array<{ inventoryId: string; why: string }> }> {
  const { data } = await apiClient.post(
    `/pos-hub/history/${encodeURIComponent(restaurantId)}/pars`,
    { items },
  );
  return data;
}

/** The till's past item names no good is linked to become match proposals. */
export async function matchHistoryItems(restaurantId: string): Promise<void> {
  await apiClient.post(`/pos-hub/history/${encodeURIComponent(restaurantId)}/match`, {});
}

export interface TillDryRun {
  checks: number;
  lines: number;
  linked: number;
  unlinked: number;
}

/**
 * Sends the sample sale to the house's dry-run address, signed here with the
 * key still on screen (the same hex HMAC-SHA256 the till would send). The
 * gateway reads it and writes nothing.
 */
export async function dryRunTill(
  path: string,
  secret: string,
  provider: string,
  restaurantId: string,
  body: string,
): Promise<TillDryRun> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`${provider}:${restaurantId}:dry-run.${body}`),
  );
  const signature = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
  const { data } = await apiClient.post<TillDryRun>(`${path}/dry-run`, body, {
    headers: { "Content-Type": "application/json", "X-Pos-Hub-Signature": signature },
  });
  return data;
}

// ===========================================================================
// RUNG UNDER COST (r115 invoices-r115-6, gateway #3177/#3231)
// ===========================================================================

/** One till button that took less than it cost, as the gateway folded it. */
export interface UnderCostButton {
  button: string;
  lines: number;
  /** Cost minus revenue over this button's under-cost lines, in cents. */
  underCents: number;
  worst: { checkId: string; underCents: number };
}

/** GET /pos-hub/under-cost/:restaurantId?days=7|30, verbatim. */
export interface UnderCostResponse {
  days: 7 | 30;
  from: string;
  to: string;
  currency: string | null;
  buttons: UnderCostButton[];
  linesUnder: number;
  underCents: number;
  given: { lines: number; costCents: number };
  apart: {
    taxWithheld: number;
    costNotKept: number;
    priceNotKept: number;
    voided: number;
    notOnACheck: number;
    /** #3231: rung at or above cost, but the check's discount was not stated. */
    discountNotStated?: number;
  };
  checks: number;
}

export async function getUnderCost(
  days: 7 | 30,
  restaurantId?: string,
): Promise<UnderCostResponse> {
  const id = requireRestaurant(restaurantId);
  const { data } = await apiClient.get<UnderCostResponse>(
    `/pos-hub/under-cost/${encodeURIComponent(id)}`,
    { params: { days } },
  );
  return data;
}

/**
 * DEPOSITS HELD BY EACH VENDOR (r113 invoices-r113-g5).
 *
 * The keg, crate and bottle deposits the house has paid and not had back, per
 * vendor and per currency. Deposits are never cost (F14, landed-cost.ts:14);
 * this is the balance a vendor owes back when the empties go home.
 *
 * INVARIANT
 *   held(vendor, currency) = Σ over verified invoices and credit memos of
 *     sign(paper) × (deposits(paper) − crv(paper))
 *   where deposits(paper) is `depositsOfPaper` (purchases-by-category.ts, the
 *   one rule both readers use) and sign is −1 for a credit memo. A credit memo
 *   for empties returned, or a negative deposit line on an invoice, lowers it.
 *   Two currencies are never added; a paper that states no currency is counted
 *   and added to nothing. All sums are integer cents.
 *
 * CRV (California's container redemption value and its kin) is paid at the
 * till and comes back only if the house redeems the containers, not from the
 * vendor, so it is summed apart and never counted as held.
 *
 * Every read names the house; the papers are read by keyset on id, so a house
 * with more than 1000 verified papers is read whole.
 */
import { paperSign } from "./documents-export";
import {
  PURCHASE_DOC_TYPES,
  depositsOfPaper,
  laySnapshotKinds,
  readClassedLines,
  type PaperIn,
} from "./purchases-by-category";

export interface VendorDeposits {
  /** providers.id; null when the paper names no vendor. */
  vendorId: string | null;
  /** providers.name; null when not named. */
  vendor: string | null;
  currency: string;
  /** Cents the vendor holds: deposits paid less deposits credited back. */
  held: number;
  /** Cents of CRV paid on these papers (back only if redeemed). */
  crv: number;
  papers: number;
}

export interface DepositsHeld {
  vendors: VendorDeposits[];
  /** Papers with a deposit but no stated currency: counted, added to nothing. */
  papersWithoutCurrency: number;
}

type Client = { from: (t: string) => any };
const PAGE = 1000;

export type HeldPaper = PaperIn & { provider_id?: string | null; extracted?: unknown };

/** The pure fold: one row per (vendor, currency) with a non-zero figure. */
export function foldDepositsHeld(
  papers: HeldPaper[],
  linesByPaper: Map<string, Parameters<typeof depositsOfPaper>[1]>,
  names: Map<string, string | null>,
): DepositsHeld {
  const by = new Map<string, VendorDeposits>();
  let papersWithoutCurrency = 0;
  for (const p of papers) {
    if (!(PURCHASE_DOC_TYPES as readonly string[]).includes(String(p.doc_type ?? ""))) continue;
    const { deposits, crv } = depositsOfPaper(p, linesByPaper.get(p.id) ?? []);
    if (deposits === 0 && crv === 0) continue;
    const cur = (p.currency ?? "").trim().toUpperCase();
    if (!cur) {
      papersWithoutCurrency++;
      continue;
    }
    const sign = paperSign(p.doc_type);
    const vid = p.provider_id ?? null;
    const key = `${vid ?? ""}\u0000${cur}`;
    const acc = by.get(key) ?? {
      vendorId: vid,
      vendor: vid ? (names.get(vid) ?? null) : null,
      currency: cur,
      held: 0,
      crv: 0,
      papers: 0,
    };
    acc.held += sign * (deposits - crv);
    acc.crv += sign * crv;
    acc.papers++;
    by.set(key, acc);
  }
  const vendors = [...by.values()]
    .filter((v) => v.held !== 0 || v.crv !== 0)
    .sort(
      (a, b) =>
        a.currency.localeCompare(b.currency) ||
        b.held - a.held ||
        (a.vendor ?? "").localeCompare(b.vendor ?? ""),
    );
  return { vendors, papersWithoutCurrency };
}

/** Every verified purchase paper of the house, by keyset on id past PostgREST's cap. */
async function verifiedPapers(db: Client, restaurantId: string, vendorId?: string): Promise<HeldPaper[]> {
  const out: HeldPaper[] = [];
  let after: string | null = null;
  for (;;) {
    let q = db
      .from("procurement_documents")
      .select(
        "id, doc_type, currency, total, tax, deposit_total, provider_id, extracted",
      )
      .eq("restaurant_id", restaurantId)
      .eq("status", "verified")
      .in("doc_type", [...PURCHASE_DOC_TYPES]);
    if (vendorId) q = q.eq("provider_id", vendorId);
    if (after) q = q.gt("id", after);
    const { data, error } = await q.order("id", { ascending: true }).limit(PAGE);
    if (error) throw new Error(`The verified papers could not be read: ${error.message}`);
    const rows = (data ?? []) as HeldPaper[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
    after = rows[rows.length - 1].id;
  }
}

/** A vendor of this house, or null when the house holds no such vendor. */
export async function houseVendor(
  db: Client,
  restaurantId: string,
  vendorId: string,
): Promise<{ id: string; name: string | null } | null> {
  const { data, error } = await db
    .from("providers")
    .select("id, name")
    .eq("restaurant_id", restaurantId)
    .eq("id", vendorId)
    .limit(1);
  if (error) throw new Error(`The vendor could not be read: ${error.message}`);
  const row = ((data ?? []) as Array<{ id: string; name: string | null }>)[0];
  return row ?? null;
}

export async function readDepositsHeld(
  db: Client,
  restaurantId: string,
  vendorId?: string,
): Promise<DepositsHeld> {
  const papers = await verifiedPapers(db, restaurantId, vendorId);
  const lines = await readClassedLines(
    db,
    restaurantId,
    papers.map((p) => p.id),
  );
  await laySnapshotKinds(db, papers, lines);
  const vids = [...new Set(papers.map((p) => p.provider_id).filter(Boolean))] as string[];
  const names = new Map<string, string | null>();
  for (let i = 0; i < vids.length; i += 200) {
    const { data, error } = await db
      .from("providers")
      .select("id, name")
      .eq("restaurant_id", restaurantId)
      .in("id", vids.slice(i, i + 200))
      .order("id", { ascending: true })
      .limit(PAGE);
    if (error) throw new Error(`The vendors' names could not be read: ${error.message}`);
    for (const r of (data ?? []) as Array<{ id: string; name: string | null }>) names.set(r.id, r.name ?? null);
  }
  return foldDepositsHeld(papers, lines, names);
}

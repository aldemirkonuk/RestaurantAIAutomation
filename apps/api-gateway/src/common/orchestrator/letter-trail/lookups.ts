/** The facts code fetches before the model runs (ADR 0440). Reads only. */
import { normalizeUnitPrice } from "../../../analytics/engine/vendor-price-consensus";
import { learnHouseVoice, type HouseVoice } from "./manager-wording";
import {
  medianOf,
  searchShopPrices,
  termsNameSerper,
  type WebPrice,
} from "./web-price";

type Db = any;
type Warn = (message: string) => void;

/**
 * What this house was charged or quoted before, per bottle, in this currency.
 * `null` is "not known": no wine, no rows, or the read failed (logged).
 */
export async function pastPrice(
  db: Db,
  restaurantId: string,
  masterWineId: string | null,
  currency: string | null,
  warn: Warn,
): Promise<{ median: number; count: number } | null> {
  if (!masterWineId || !currency) return null;
  try {
    const { data, error } = await db
      .from("vendor_price_observations")
      .select(
        "raw_price, currency, source_type, observed_at, pack_size, unit_volume_ml, yield_factor",
      )
      .eq("restaurant_id", restaurantId)
      .eq("master_wine_id", masterWineId)
      .eq("currency", currency)
      .in("source_type", ["invoice", "quote"])
      .order("observed_at", { ascending: false })
      .limit(24);
    if (error) throw new Error(error.message);
    const prices = ((data ?? []) as any[])
      .map(
        (r) =>
          normalizeUnitPrice({
            price: Number(r.raw_price),
            sourceType: r.source_type,
            observedAt: r.observed_at,
            packSize: Number(r.pack_size) || 1,
            unitVolumeMl: r.unit_volume_ml ?? undefined,
            yieldFactor: Number(r.yield_factor) || 1,
          }).unitPrice,
      )
      .filter((n): n is number => n != null && Number.isFinite(n) && n > 0);
    return prices.length
      ? { median: medianOf(prices), count: prices.length }
      : null;
  } catch (e: any) {
    warn(
      `Past prices could not be read (${e?.message}); the plan goes on without them.`,
    );
    return null;
  }
}

/** How this house writes, from letters its own people sent. */
export async function houseVoice(
  db: Db,
  restaurantId: string,
  warn: Warn,
): Promise<HouseVoice | null> {
  try {
    const { data, error } = await db
      .from("procurement_conversations")
      .select("content, message_text, ai_generated")
      .eq("restaurant_id", restaurantId)
      .eq("direction", "outbound")
      .eq("channel", "email")
      .eq("status", "SENT")
      .not("sent_by_user_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(40);
    if (error) throw new Error(error.message);
    return learnHouseVoice(data ?? []);
  } catch (e: any) {
    warn(
      `Sent letters could not be read (${e?.message}); writing in the plain voice.`,
    );
    return null;
  }
}

/** Off unless switched on, keyed, and the owner's accepted terms name Serper. */
export async function webPrice(
  db: Db,
  x: {
    switchedOn: boolean;
    apiKey: string | undefined;
    restaurantId: string;
    wineName: string | null;
    currency: string | null;
  },
  warn: Warn,
): Promise<WebPrice | null> {
  if (!x.switchedOn || !x.apiKey || !x.wineName || !x.currency) return null;
  try {
    const { data, error } = await db
      .from("house_data_terms_acceptances")
      .select("terms_snapshot")
      .eq("restaurant_id", x.restaurantId)
      .order("terms_version", { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    if (!termsNameSerper(data?.[0]?.terms_snapshot)) return null;
    return await searchShopPrices(x.apiKey, x.wineName, x.currency);
  } catch (e: any) {
    warn(`Shop prices were not looked up (${e?.message}).`);
    return null;
  }
}

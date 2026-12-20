/**
 * "What does this wine sell for in shops?" (ADR 0440). OFF unless the server
 * sets VENDOR_PRICE_WEB_SEARCH=on.
 *
 * It goes through Serper, the search provider the owners' data terms name, and
 * only for a house whose owner accepted terms naming it: the same rule as
 * `services/agent-orchestrator/services/house_data_terms_gate.py`. The terms
 * describe those searches as checking a menu's wines, not a vendor's price, so
 * switching this on needs the founder's word on that sentence first.
 *
 * Only the wine's name leaves. Nothing from the email does. A shop price is
 * not a trade price, so it is shown to the manager and never picks the move.
 */
import axios from "axios";
import { fold } from "./reading";

export const SERPER_HOST = "google.serper.dev";
const SYMBOL: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  TRY: "₺",
};
const WEB_MIN = 3;

export interface WebPrice {
  median: number;
  count: number;
  currency: string;
  shops: string[];
}

export function termsNameSerper(snapshot: unknown): boolean {
  const rows = (snapshot as { subprocessors?: unknown } | null)?.subprocessors;
  if (!Array.isArray(rows)) return false;
  return rows.some(
    (r) =>
      typeof r?.host === "string" &&
      r.host.split(",").some((h: string) => {
        const n = h.trim().toLowerCase();
        return n !== "" && (SERPER_HOST === n || SERPER_HOST.endsWith(`.${n}`));
      }),
  );
}

export const medianOf = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Keep only results for this very wine, one bottle, in our currency. */
export function shopPrices(
  data: unknown,
  wineName: string,
  currency: string,
): WebPrice | null {
  const symbol = SYMBOL[currency.toUpperCase()];
  const rows = (data as { shopping?: unknown } | null)?.shopping;
  if (!symbol || !Array.isArray(rows)) return null;
  const need = (fold(wineName).match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (w) => w.length > 2,
  );
  if (!need.length) return null;
  const prices: number[] = [];
  const shops: string[] = [];
  for (const r of rows) {
    const t = fold(String(r?.title ?? ""));
    if (!need.every((w) => t.includes(w))) continue;
    if (/\b(case|pack|magnum|1\.5 ?l|375 ?ml|half)\b/.test(t)) continue;
    const p = String(r?.price ?? "").trim();
    if (!p.startsWith(symbol)) continue;
    const n = Number(
      p
        .slice(symbol.length)
        .replace(/,(?=\d{3})/g, "")
        .match(/^\s*[\d.]+/)?.[0],
    );
    if (!(n > 0)) continue;
    prices.push(n);
    shops.push(String(r?.source ?? "").slice(0, 60));
  }
  if (prices.length < WEB_MIN) return null;
  return {
    median: medianOf(prices),
    count: prices.length,
    currency: currency.toUpperCase(),
    shops: shops.filter(Boolean).slice(0, 3),
  };
}

/** Throws on a failed call; the caller records "not looked up", never "no price". */
export async function searchShopPrices(
  apiKey: string,
  wineName: string,
  currency: string,
): Promise<WebPrice | null> {
  const { data } = await axios.post(
    `https://${SERPER_HOST}/shopping`,
    { q: wineName, num: 10 },
    {
      headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
      timeout: 8_000,
    },
  );
  return shopPrices(data, wineName, currency);
}

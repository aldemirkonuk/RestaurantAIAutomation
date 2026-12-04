/**
 * "Also write to the others on their letter" (r112 mail-gap g1, an ADR 0396 note).
 *
 * A reply goes to the address that wrote, and it may also go to the people that
 * person's own letter went to: never anyone else. The candidates are read from
 * stored rows (`procurement_conversations.to_addresses`, To and Cc as the mail
 * arrived), never typed. The house's own addresses are taken out: every live
 * grant's mailbox and the platform's relay domains, so the house never copies
 * itself.
 */

/** At most this many people are copied on one reply (the DTO says so too). */
export const ALSO_TO_MAX = 10;

/** The platform's own relay domains: an address there is the house's, never a person's. */
export const HOUSE_RELAY_DOMAINS: readonly string[] = ["mudavym.com", "wineops.ai"];

export const ALSO_TO_NOT_THEIRS =
  "Only the people their letter went to can be copied. Nothing was queued and nothing was sent.";
export const ALSO_TO_ROLE =
  "Only the house's owner or a manager can copy the others on a letter. Nothing was queued and nothing was sent.";
export const ALSO_TO_NEEDS_ANSWER =
  "Only a reply can copy the others on the letter it answers. Nothing was queued and nothing was sent.";

/** Case- and whitespace-insensitive address comparison. */
export function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

const ADDRESS_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

function relayAddress(address: string): boolean {
  const domain = address.trim().toLowerCase().split("@")[1] ?? "";
  return HOUSE_RELAY_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/**
 * The people a reply may copy: every address on the stored lists, once, in the
 * order first seen, minus `exclude` (the writer already in To) and minus the
 * house's own (`house`, lower case, and the relay domains). Anything that is not
 * a bare address is dropped, never repaired.
 */
export function alsoToCandidates(
  stored: ReadonlyArray<unknown>,
  exclude: ReadonlyArray<string | null | undefined>,
  house: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  const skip = exclude.filter((e): e is string => typeof e === "string" && e.trim() !== "");
  for (const list of stored) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (typeof raw !== "string") continue;
      const address = raw.trim();
      if (!ADDRESS_RE.test(address)) continue;
      if (house.has(address.toLowerCase()) || relayAddress(address)) continue;
      if (skip.some((e) => sameAddress(e, address))) continue;
      if (out.some((o) => sameAddress(o, address))) continue;
      out.push(address);
    }
  }
  return out;
}

/** The asked-for addresses that are not among the allowed ones (each compared with `sameAddress`). */
export function notAllowed(asked: ReadonlyArray<string>, allowed: ReadonlyArray<string>): string[] {
  return asked.filter((a) => !allowed.some((ok) => sameAddress(ok, a)));
}

/** The asked-for list as it is sealed, stored and sent: trimmed, once each, in the order asked. */
export function alsoToList(asked: ReadonlyArray<string> | null | undefined): string[] {
  const out: string[] = [];
  for (const a of asked ?? []) {
    const t = typeof a === "string" ? a.trim() : "";
    if (t && !out.some((o) => sameAddress(o, t))) out.push(t);
  }
  return out;
}

/**
 * Every address this house's own mail lives at, lower case: each live grant's
 * mailbox, whatever its scopes. A failed read throws: "not ours" is never a guess.
 */
export async function houseOwnAddresses(
  db: { from: (table: string) => any },
  restaurantId: string,
): Promise<Set<string>> {
  const { data, error } = await db
    .from("integration_oauth_connections")
    .select("account_email, restaurant_id")
    .eq("restaurant_id", restaurantId)
    .is("revoked_at", null);
  if (error) {
    throw new Error(`The house's own addresses could not be read (${error.message}).`);
  }
  const out = new Set<string>();
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    if (r.restaurant_id !== restaurantId || typeof r.account_email !== "string") continue;
    const a = r.account_email.trim().toLowerCase();
    if (a) out.add(a);
  }
  return out;
}

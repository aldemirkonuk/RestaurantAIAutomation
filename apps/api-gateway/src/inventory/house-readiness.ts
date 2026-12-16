import { HttpException, HttpStatus } from "@nestjs/common";

/**
 * r115 onb-7: the two lines of "Will the house run tonight?" that had no read
 * (onboarding-r114-g4). Exact counts, never read from a capped row list
 * (PostgREST max_rows = 1000 would cut a big house's list silently).
 *
 *  - goodsWithoutPar: active goods whose par is unset or 0 or less. Stock is
 *    never read here: the summary's `unknownCount` lumps "no par" together
 *    with "stock unread", and a good counted yesterday with no par is not
 *    unknown, it is unprotected.
 *  - vendorsWithoutEmail: vendors some active good is bought from that hold
 *    no address anywhere in their book (`contact_email`, `primary_contact.email`,
 *    `provider_contacts.email`: the list conversations/mail.refile.ts reads),
 *    with the goods behind them. An order to one of these cannot be sent.
 *
 * A read that fails throws a 503. It is never "0 goods": that would tick the
 * line (ADR 0020).
 */
export type HouseReadiness = {
  goodsWithoutPar: number;
  vendorsWithoutEmail: number;
  goodsOnThoseVendors: number;
};

const PAGE = 1000;
const CHUNK = 150;
const UNREADABLE = "The house's readiness could not be read just now.";

type Client = { from: (table: string) => any };

const fail = (): never => {
  throw new HttpException(UNREADABLE, HttpStatus.SERVICE_UNAVAILABLE);
};
const blank = (v: unknown) => typeof v !== "string" || !v.trim();

export async function readHouseReadiness(
  client: Client,
  houseId: string,
): Promise<HouseReadiness> {
  const goods = () =>
    client
      .from("restaurant_inventory")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", houseId)
      .eq("is_active", true)
      .is("deleted_at", null);

  const [unset, nonPositive] = await Promise.all([
    goods().is("threshold_min", null),
    goods().not("threshold_min", "is", null).lte("threshold_min", 0),
  ]);
  if (unset.error || nonPositive.error) fail();
  const goodsWithoutPar = (unset.count ?? 0) + (nonPositive.count ?? 0);

  // goodId -> vendor, paged: a row read is capped at 1000.
  const goodsPerVendor = new Map<string, number>();
  for (let from = 0; ; from += PAGE) {
    const page = await client
      .from("restaurant_inventory")
      .select("id, provider_id")
      .eq("restaurant_id", houseId)
      .eq("is_active", true)
      .is("deleted_at", null)
      .not("provider_id", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (page.error) fail();
    const rows = (page.data ?? []) as { provider_id: string }[];
    for (const r of rows) goodsPerVendor.set(r.provider_id, (goodsPerVendor.get(r.provider_id) ?? 0) + 1);
    if (rows.length < PAGE) break;
  }

  const ids = [...goodsPerVendor.keys()];
  let vendorsWithoutEmail = 0;
  let goodsOnThoseVendors = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const [vendors, contacts] = await Promise.all([
      client
        .from("providers")
        .select("id, contact_email, primary_contact")
        .eq("restaurant_id", houseId)
        .is("deleted_at", null)
        .in("id", chunk),
      client.from("provider_contacts").select("provider_id, email").in("provider_id", chunk),
    ]);
    if (vendors.error || contacts.error) fail();
    const withContactEmail = new Set(
      ((contacts.data ?? []) as { provider_id: string; email: unknown }[])
        .filter((c) => !blank(c.email))
        .map((c) => c.provider_id),
    );
    for (const v of (vendors.data ?? []) as {
      id: string;
      contact_email: unknown;
      primary_contact: { email?: unknown } | null;
    }[]) {
      if (!blank(v.contact_email) || !blank(v.primary_contact?.email) || withContactEmail.has(v.id)) continue;
      vendorsWithoutEmail++;
      goodsOnThoseVendors += goodsPerVendor.get(v.id) ?? 0;
    }
  }
  return { goodsWithoutPar, vendorsWithoutEmail, goodsOnThoseVendors };
}

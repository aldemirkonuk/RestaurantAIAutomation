/**
 * GET /mail/person (r113 mail-gap g1): "Who they are" on a Mail person page.
 *
 * The addresses a person's letters came from and the house's addresses they
 * went to are counted in SQL (mail_person_addresses), so a vendor with more
 * than 1000 letters is counted whole. A vendor also brings its book contacts
 * and the number of orders still open with it (a count the database makes,
 * never a page of rows).
 *
 * Who may ask about whom is the person list's rule: a caller who is not an
 * owner or a manager reads vendors only. A team or guest key from such a
 * caller, a key of another house, a malformed key and a person this house has
 * no mail with all get the same 404, in the words the person page already
 * says, so the answer never tells one from another.
 */
import {
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { readHouseZone } from "../common/house-day";
import { ORDER_CLOSED_STATUSES } from "../procurement/order-status";
import {
  PERSON_KEY_RE,
  READ_FAILED,
  WITHHOLD_HOUSE_CANCELLED,
  WITHHOLD_HOUSE_DRAFT,
  otherPersonOf,
  withholdsHouseLetters,
} from "./mail.read-rules";
import type {
  MailPersonAddress,
  MailPersonCard,
  MailPersonContact,
} from "./mail.types";

export const PERSON_NOT_FOUND = "This house has no mail with that person.";
const CONTACTS_SHOWN = 10;

const logger = new Logger("MailPerson");

function failed(what: string, error: { message?: string } | null | undefined): never {
  logger.error(`mail person ${what} read failed: ${error?.message ?? "unknown"}`);
  throw new ServiceUnavailableException(READ_FAILED);
}

function addressOf(r: any): MailPersonAddress {
  return {
    address: String(r.address),
    letters: Number(r.letters ?? 0),
    lastAt: typeof r.last_at === "string" ? r.last_at : null,
  };
}

function contactOf(r: any): MailPersonContact {
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return {
    name: text(r.name) ?? "A contact with no name",
    email: text(r.email),
    phone: text(r.phone),
    role: text(r.role),
    primary: r.is_primary === true,
  };
}

export async function readPersonCard(
  db: any,
  houseId: string,
  callerRole: string | null | undefined,
  withRaw: unknown,
): Promise<MailPersonCard> {
  const raw = typeof withRaw === "string" ? withRaw.trim() : "";
  const providerId = PERSON_KEY_RE.exec(raw)?.[1]?.toLowerCase() ?? null;
  const other = providerId ? null : otherPersonOf(raw);
  const withhold = withholdsHouseLetters(callerRole);
  if ((!providerId && !other) || (other && withhold)) {
    throw new NotFoundException(PERSON_NOT_FOUND);
  }
  const key = providerId ? `vendor:${providerId}` : `${other!.kind}:${other!.address}`;

  // Is there mail with this person in this house that this caller may read?
  // The same question GET /mail/threads asks before it answers a person.
  let exists = db
    .from("procurement_conversations")
    .select("id")
    .eq("restaurant_id", houseId);
  exists = providerId
    ? exists.eq("provider_id", providerId)
    : exists.eq("kind", other!.kind).eq("from_address", other!.address);
  if (withhold) exists = exists.or(WITHHOLD_HOUSE_DRAFT).or(WITHHOLD_HOUSE_CANCELLED);

  const [existsRes, addrRes] = await Promise.all([
    exists.limit(1),
    db.rpc("mail_person_addresses", {
      p_restaurant_id: houseId,
      p_provider_id: providerId,
      p_kind: other?.kind ?? null,
      p_address: other?.address ?? null,
      p_withhold_house_letters: withhold,
    }),
  ]);
  if (existsRes.error) failed("person", existsRes.error);
  if (!((existsRes.data ?? []) as unknown[]).length) {
    throw new NotFoundException(PERSON_NOT_FOUND);
  }
  if (addrRes.error) failed("addresses", addrRes.error);

  let zone: string | null;
  try {
    zone = (await readHouseZone(db, houseId)).zone;
  } catch (e) {
    failed("zone", { message: (e as Error)?.message });
  }

  const rows = (addrRes.data ?? []) as any[];
  const card: MailPersonCard = {
    key,
    zone,
    writesFrom: rows.filter((r) => r.side === "from" && r.address).map(addressOf),
    lettersWithNoAddress: Number(rows.find((r) => r.side === "none")?.letters ?? 0),
    writesTo: withhold
      ? null
      : rows.filter((r) => r.side === "to" && r.address).map(addressOf),
    vendor: null,
  };
  if (!providerId) return card;

  const [contactsRes, ordersRes] = await Promise.all([
    db
      .from("provider_contacts")
      // provider_contacts has no restaurant_id and procurement_conversations.provider_id is a plain FK,
      // so the house proof is the provider's own row (as every other reader of it does).
      .select("name, email, phone, role, is_primary, providers!inner(restaurant_id)")
      .eq("providers.restaurant_id", houseId)
      .eq("provider_id", providerId)
      .order("is_primary", { ascending: false })
      .order("name", { ascending: true })
      .limit(CONTACTS_SHOWN),
    db
      .from("procurement_orders")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", houseId)
      .eq("provider_id", providerId)
      .not("status", "in", `(${ORDER_CLOSED_STATUSES.join(",")})`),
  ]);
  if (contactsRes.error) failed("contacts", contactsRes.error);
  if (ordersRes.error) failed("open orders", ordersRes.error);
  return {
    ...card,
    vendor: {
      providerId,
      contacts: ((contactsRes.data ?? []) as any[]).map(contactOf),
      openOrders: Number(ordersRes.count ?? 0),
    },
  };
}

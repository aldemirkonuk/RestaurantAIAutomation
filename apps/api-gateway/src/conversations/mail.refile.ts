/**
 * "They are a vendor..." (r112 mail-gap g6, ADR 0396 r112 note). A guest the
 * wide reading filed turns out to be a vendor: once their address is in that
 * vendor's book (a new vendor from AddVendorPanel, or a contact added to an
 * existing one), every letter of that guest in this house is re-filed as the
 * vendor's by `mail_refile_guest_as_vendor`, and the house's notes under the
 * guest move with them.
 *
 * Session's calls (founder delegated 2026-11-07):
 * - THE ADDRESS MUST BE IN THAT VENDOR'S BOOK FIRST. The reader files by the
 *   book, so the letters that arrive tomorrow land where the re-filed ones now
 *   are; a re-file under a vendor whose book lacks the address would split the
 *   person again at the next letter. Rejected: re-filing under any vendor of
 *   the house (the next letter would be a guest's again), and adding the
 *   contact here (the vendor book has its own writers and their checks).
 * - The grant stamps are kept (the function changes kind and provider_id
 *   only). Revoking the wide reading then treats these as the vendor letters
 *   they now are: deleted with no vendor-only reading, kept and handed to it
 *   with one (decision 2026-11-19, DD-r108-5). Rejected: a marker that forces
 *   them to be deleted, which would delete mail the house now keeps under a
 *   vendor.
 * - Owners and managers only, refused before any read.
 */
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { UUID_RE, withholdsHouseLetters } from "./mail.read-rules";

export const REFILE_RPC = "mail_refile_guest_as_vendor";
export const REFILE_NOT_YOURS =
  "Only the house's owner or a manager can file a guest as a vendor.";
export const REFILE_BAD_INPUT = "Name the guest's address and the vendor.";
export const REFILE_NO_VENDOR = "No such vendor in this house.";
export const REFILE_FAILED =
  "The guest's letters could not be filed under the vendor just now, so nothing moved. Try again.";

const ADDRESS_RE = /^[^\s:@]+@[^\s:@]+$/;

type Db = { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };

export interface RefileResult {
  /** The person the page reopens as. */
  key: string;
  providerId: string;
  letters: number;
  notes: number;
}

/** The addresses in one vendor's book (contact_email, primary_contact.email, provider_contacts), lower case. */
async function vendorBook(db: Db, houseId: string, providerId: string): Promise<string[]> {
  const vendor = await db
    .from("providers")
    .select("id, restaurant_id, contact_email, primary_contact")
    .eq("id", providerId)
    .eq("restaurant_id", houseId)
    .is("deleted_at", null)
    .maybeSingle();
  if (vendor.error) throw new ServiceUnavailableException(REFILE_FAILED);
  const row = vendor.data as Record<string, any> | null;
  if (!row || row.restaurant_id !== houseId) throw new NotFoundException(REFILE_NO_VENDOR);
  const contacts = await db.from("provider_contacts").select("email").eq("provider_id", providerId);
  if (contacts.error) throw new ServiceUnavailableException(REFILE_FAILED);
  const primary = row.primary_contact as Record<string, unknown> | null;
  return [row.contact_email, primary?.email, ...((contacts.data ?? []) as any[]).map((c) => c.email)]
    .filter((e): e is string => typeof e === "string" && !!e.trim())
    .map((e) => e.trim().toLowerCase());
}

export async function refileGuestAsVendor(
  db: Db,
  houseId: string,
  role: string | null | undefined,
  body: { address?: unknown; providerId?: unknown },
): Promise<RefileResult> {
  if (withholdsHouseLetters(role)) throw new ForbiddenException(REFILE_NOT_YOURS);
  const address = typeof body?.address === "string" ? body.address.trim().toLowerCase() : "";
  const providerId = typeof body?.providerId === "string" ? body.providerId.trim().toLowerCase() : "";
  if (!ADDRESS_RE.test(address) || address.length > 320 || !UUID_RE.test(providerId)) {
    throw new BadRequestException(REFILE_BAD_INPUT);
  }
  const book = await vendorBook(db, houseId, providerId);
  if (!book.includes(address)) {
    throw new UnprocessableEntityException(
      `${address} is not in that vendor's book yet. Add it as a contact of the vendor first, so the letters that come later are filed there too. Nothing moved.`,
    );
  }
  const { data, error } = await db.rpc(REFILE_RPC, {
    p_restaurant_id: houseId,
    p_address: address,
    p_provider_id: providerId,
  });
  if (error) {
    if ((error as { code?: string }).code === "P0002") throw new NotFoundException(REFILE_NO_VENDOR);
    throw new ServiceUnavailableException(REFILE_FAILED);
  }
  const row = (Array.isArray(data) ? data[0] : data) as { letters?: number; notes?: number } | null;
  return {
    key: `vendor:${providerId}`,
    providerId,
    letters: Number(row?.letters ?? 0),
    notes: Number(row?.notes ?? 0),
  };
}

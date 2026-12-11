/**
 * r112 mail-gap g6: "They are a vendor..." files one guest's letters in this
 * house under a vendor whose book holds their address.
 *
 *   - staff are refused (403) on the real route, before any read;
 *   - the address must be in that vendor's book; another house's vendor is 404;
 *   - the function is called with the house from the token, never the body's;
 *   - REVOKE AFTER RE-FILE: the grant stamp is kept, so revoking the wide
 *     reading still reaches the re-filed letters by provenance. With no
 *     vendor-only reading their raw mail is deleted; with one they are kept and
 *     handed to it, like every vendor letter (decision 2026-11-19).
 *
 * The SQL itself (pages of 1000, other house untouched, stamps kept) is pinned
 * by supabase/tests/20290406104800_a_guest_who_is_a_vendor_is_filed_as_one_test.sql;
 * here the FakeDb models it as written.
 */
import { ForbiddenException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import { FakeDb } from "../notifications/producers/testing/fake-db";
import { RawMailRetentionService } from "../communications/retention/raw-mail-retention.service";
import type { HouseMailArchiveService } from "../communications/archive/house-mail-archive.service";
import { REFILE_RPC, refileGuestAsVendor } from "./mail.refile";
import { NOTE_TABLE } from "./mail.thread-notes";
import { call, fake, useNotesApp } from "./mail.thread-notes.testing";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb";
const VENDOR = "c0000000-0000-4000-8000-000000000001";
const THEIRS = "c0000000-0000-4000-8000-000000000002";
const WIDE = "e0000000-0000-4000-8000-0000000000a1";
const NARROW = "e0000000-0000-4000-8000-0000000000a2";
const ALI = "ali@ege.example";

function build() {
  const db = new FakeDb();
  Object.assign(db.tables, {
    providers: [
      { id: VENDOR, restaurant_id: HOUSE, name: "Ege Balik", contact_email: "orders@ege.example", primary_contact: null, deleted_at: null },
      { id: THEIRS, restaurant_id: OTHER, name: "Theirs", contact_email: ALI, primary_contact: null, deleted_at: null },
    ],
    provider_contacts: [{ provider_id: VENDOR, email: "Ali@Ege.example" }],
    procurement_conversations: [
      { id: "g1", restaurant_id: HOUSE, kind: "guest", provider_id: null, from_address: ALI, direction: "inbound", mirrored_by_grant_id: WIDE, raw_deleted_at: null, message_text: "peanuts?", email_headers: { from: ALI } },
      { id: "g2", restaurant_id: HOUSE, kind: "guest", provider_id: null, from_address: ALI, direction: "outbound", mirrored_by_grant_id: null, raw_deleted_at: null, message_text: "our reply", email_headers: { answers: "g1" } },
      { id: "j1", restaurant_id: HOUSE, kind: "guest", provider_id: null, from_address: "jane@guest.example", direction: "inbound", mirrored_by_grant_id: WIDE, raw_deleted_at: null, message_text: "jane", email_headers: {} },
      { id: "b1", restaurant_id: OTHER, kind: "guest", provider_id: null, from_address: ALI, direction: "inbound", mirrored_by_grant_id: "e0000000-0000-4000-8000-0000000000b1", raw_deleted_at: null, message_text: "house B", email_headers: {} },
    ],
    [NOTE_TABLE]: [{ id: "n1", restaurant_id: HOUSE, person_key: `guest:${ALI}`, thread_key: "gm:t1", body: "Asked about peanuts" }],
    integration_oauth_connections: [{ id: WIDE, restaurant_id: HOUSE, integration_id: "gmail_read_all", revoked_at: "2026-12-03T10:00:00Z" }],
    conversation_attachments: [],
    raw_mail_sweeps: [],
  });
  const calls: Array<Record<string, any>> = [];
  // The SQL as written: this house's guest rows of the address, kind and provider only.
  db.rpcHandlers[REFILE_RPC] = (a) => {
    calls.push(a);
    const vendor = db.tables.providers.find((p) => p.id === a.p_provider_id && p.restaurant_id === a.p_restaurant_id && !p.deleted_at);
    if (!vendor) return { data: null, error: { message: "no such vendor in this house", code: "P0002" } };
    let letters = 0;
    for (const r of db.tables.procurement_conversations) {
      if (r.restaurant_id === a.p_restaurant_id && r.kind === "guest" && String(r.from_address).toLowerCase() === a.p_address) {
        r.kind = "vendor";
        r.provider_id = a.p_provider_id;
        letters += 1;
      }
    }
    let notes = 0;
    for (const n of db.tables[NOTE_TABLE]) {
      if (n.restaurant_id === a.p_restaurant_id && n.person_key === `guest:${a.p_address}`) {
        n.person_key = `vendor:${a.p_provider_id}`;
        notes += 1;
      }
    }
    return { data: [{ letters, notes }], error: null };
  };
  const row = (id: string) => db.tables.procurement_conversations.find((r) => r.id === id)!;
  return { db, calls, row };
}

const noArchive = {
  settingsFor: async () => ({ armed: false, mode: "off" }),
  runExport: async () => ({ exported: 0, failed: 0, considered: 0 }),
} as unknown as HouseMailArchiveService;

function retention(db: FakeDb) {
  (db as any).storage = { from: () => ({ remove: async () => ({ data: null, error: null }) }) };
  return new RawMailRetentionService({ supabase: db } as any, undefined, noArchive);
}

describe("They are a vendor (r112 g6)", () => {
  useNotesApp();

  it("staff are refused on the real route, before anything is read", async () => {
    fake.reads = [];
    const res = await call("POST", "/people/refile", { role: "staff", body: { address: ALI, providerId: VENDOR } });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/owner or a manager/);
    expect(fake.reads).toHaveLength(0);
    const { db } = build();
    const from = jest.spyOn(db, "from");
    await expect(refileGuestAsVendor(db, HOUSE, "staff", { address: ALI, providerId: VENDOR })).rejects.toThrow(ForbiddenException);
    expect(from).not.toHaveBeenCalled();
  });

  it("files the guest's letters and notes under the vendor whose book holds the address, in this house only", async () => {
    const t = build();
    const out = await refileGuestAsVendor(t.db, HOUSE, "manager", { address: " ALI@ege.example ", providerId: VENDOR });
    expect(out).toEqual({ key: `vendor:${VENDOR}`, providerId: VENDOR, letters: 2, notes: 1 });
    expect(t.calls).toEqual([{ p_restaurant_id: HOUSE, p_address: ALI, p_provider_id: VENDOR }]);
    expect(t.row("g1")).toMatchObject({ kind: "vendor", provider_id: VENDOR, mirrored_by_grant_id: WIDE });
    expect(t.row("j1").kind).toBe("guest");
    expect(t.row("b1").kind).toBe("guest");
    expect(t.db.tables[NOTE_TABLE][0].person_key).toBe(`vendor:${VENDOR}`);
  });

  it("refuses an address not yet in that vendor's book, and another house's vendor, before the function runs", async () => {
    const t = build();
    await expect(refileGuestAsVendor(t.db, HOUSE, "owner", { address: "jane@guest.example", providerId: VENDOR })).rejects.toThrow(
      UnprocessableEntityException,
    );
    await expect(refileGuestAsVendor(t.db, HOUSE, "owner", { address: ALI, providerId: THEIRS })).rejects.toThrow(NotFoundException);
    await expect(refileGuestAsVendor(t.db, HOUSE, "owner", { address: "nope", providerId: VENDOR })).rejects.toThrow(/Name the guest/);
    expect(t.calls).toHaveLength(0);
  });

  it("a vendor gone between the book read and the function is 404; a failed call is 503 and says nothing moved", async () => {
    const t = build();
    t.db.rpcHandlers[REFILE_RPC] = () => ({ data: null, error: { message: "gone", code: "P0002" } });
    await expect(refileGuestAsVendor(t.db, HOUSE, "owner", { address: ALI, providerId: VENDOR })).rejects.toThrow(NotFoundException);
    t.db.rpcHandlers[REFILE_RPC] = () => ({ data: null, error: { message: "timeout" } });
    await expect(refileGuestAsVendor(t.db, HOUSE, "owner", { address: ALI, providerId: VENDOR })).rejects.toThrow(ServiceUnavailableException);
  });

  it("revoke after re-file: with no vendor-only reading, the re-filed letter's raw mail is deleted by its grant stamp", async () => {
    const t = build();
    await refileGuestAsVendor(t.db, HOUSE, "owner", { address: ALI, providerId: VENDOR });
    const run = await retention(t.db).sweepForRevokedGrant({ connectionId: WIDE, restaurantId: HOUSE, ownerUserId: null, integrationId: "gmail_read_all" });
    expect(t.row("g1").raw_deleted_at).toEqual(expect.any(String));
    expect(t.row("g1").message_text).toMatch(/was deleted on .* because the mailbox grant that mirrored it was disconnected/);
    expect(t.db.tables.procurement_conversations.find((r) => r.id === "j1")).toBeUndefined();
    expect(t.row("b1").message_text).toBe("house B");
    expect(run.considered).toBe(2);
  });

  it("revoke after re-file: with the vendor-only reading consented, the re-filed letter is kept and handed to it", async () => {
    const t = build();
    t.db.tables.integration_oauth_connections.push({ id: NARROW, restaurant_id: HOUSE, integration_id: "gmail_read", revoked_at: null });
    await refileGuestAsVendor(t.db, HOUSE, "owner", { address: ALI, providerId: VENDOR });
    await retention(t.db).sweepForRevokedGrant({ connectionId: WIDE, restaurantId: HOUSE, ownerUserId: null, integrationId: "gmail_read_all" });
    expect(t.row("g1")).toMatchObject({ message_text: "peanuts?", raw_deleted_at: null, mirrored_by_grant_id: NARROW });
  });
});

import { DatabaseService } from "../../database/database.service";
import { RawMailRetentionService } from "./raw-mail-retention.service";

/**
 * Revoking the wide reading deletes the house's own replies to the letters that
 * grant read (r107, DD-r106-6 / DD-r107-9). A reply is filed under the person it
 * answered but was never mirrored, so no grant stamp finds it. It goes by
 * PROVENANCE: its `email_headers.answers` (or `in_reply_to`) names a letter whose
 * `mirrored_by_grant_id` is the revoked grant. Never by thread kind: a
 * mislabelled vendor thread must survive.
 *
 * An in-memory table that really applies eq / in / is / range, including the
 * `column->>key` paths, so a guard removed from the service changes what is
 * left in it.
 */

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const MAX_ROWS = 1000;
const GRANT = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";

type Row = Record<string, any>;

function world(opts: {
  rows: Row[];
  connections?: Row[];
  failRepliesRead?: boolean;
  failStray?: boolean;
  windowDays?: number;
  /** Fail the window sweep's read of the house's own replies to people (`id, sent_at, ...`). */
  failOwnRepliesRead?: boolean;
  /** Fail every read of `integration_oauth_connections`. */
  failConnectionsRead?: boolean;
}) {
  const tables: Record<string, Row[]> = {
    procurement_conversations: opts.rows,
    integration_oauth_connections: opts.connections ?? [],
    house_mail_retention_windows: opts.windowDays ? [{ restaurant_id: HOUSE, figure_days: opts.windowDays }] : [],
  };
  const val = (r: Row, c: string) => {
    const [head, key] = c.split("->>");
    return key ? (r[head] ?? {})[key] : r[c];
  };
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let mode: "select" | "update" | "delete" = "select";
    let body: Row = {};
    let range: [number, number] | null = null;
    let jsonIn = false;
    let jsonIs = false;
    let ordered = false;
    let columns = "";
    const b: any = {};
    b.select = (c?: string) => ((columns = c ?? ""), b);
    b.eq = (c: string, v: unknown) => (filters.push((r) => val(r, c) === v), b);
    b.in = (c: string, v: unknown[]) => {
      if (c.includes("->>")) jsonIn = true;
      filters.push((r) => v.includes(val(r, c)));
      return b;
    };
    b.is = (c: string, v: null) => (c.includes("->>") && (jsonIs = true), filters.push((r) => (val(r, c) ?? null) === v), b);
    b.not = (c: string, _op: string, v: null) => (filters.push((r) => (val(r, c) ?? null) !== v), b);
    b.limit = () => b;
    b.order = () => ((ordered = true), b);
    b.range = (a: number, z: number) => ((range = [a, z]), b);
    b.insert = () => b;
    b.update = (x: Row) => ((mode = "update"), (body = x), b);
    b.delete = () => ((mode = "delete"), b);
    b.then = (resolve: (v: unknown) => unknown) => {
      const rows = tables[table] ?? [];
      let hit = rows.filter((r) => filters.every((f) => f(r)));
      if (opts.failRepliesRead && table === "procurement_conversations" && mode === "select" && jsonIn) {
        return Promise.resolve({ data: null, error: { message: "timeout" } }).then(resolve);
      }
      if (
        opts.failOwnRepliesRead &&
        table === "procurement_conversations" &&
        mode === "select" &&
        columns.startsWith("id, sent_at")
      ) {
        return Promise.resolve({ data: null, error: { message: "replies timeout" } }).then(resolve);
      }
      if (opts.failConnectionsRead && table === "integration_oauth_connections") {
        return Promise.resolve({ data: null, error: { message: "connections timeout" } }).then(resolve);
      }
      if (opts.failStray && table === "procurement_conversations" && mode === "select" && jsonIs) {
        return Promise.resolve({ data: null, error: { message: "stray timeout" } }).then(resolve);
      }
      if (mode === "update") hit.forEach((r) => Object.assign(r, body));
      if (mode === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
      if (ordered) hit = [...hit].sort((x, y) => String(x.id).localeCompare(String(y.id)));
      // PostgREST max_rows = 1000 (supabase/config.toml): an unranged select, and a ranged one
      // asking for more, return at most 1,000 rows, with no error. Writes are not capped here.
      if (mode === "select") {
        const [a, z] = range ?? [0, MAX_ROWS - 1];
        hit = hit.slice(a, Math.min(z + 1, a + MAX_ROWS));
      }
      return Promise.resolve({ data: hit.map((r) => ({ ...r })), error: null }).then(resolve);
    };
    return b;
  };
  const db = {
    supabase: {
      from,
      storage: { from: () => ({ remove: () => Promise.resolve({ data: null, error: null }) }) },
    },
  } as unknown as DatabaseService;
  return { db, tables };
}

const row = (id: string, over: Row): Row => ({
  id,
  restaurant_id: HOUSE,
  kind: "vendor",
  direction: "inbound",
  status: null,
  raw_deleted_at: null,
  mirrored_by_grant_id: null,
  message_id: null,
  email_headers: {},
  ...over,
});
const reply = (id: string, answers: string | null, over: Row = {}): Row =>
  row(id, {
    kind: "guest",
    direction: "outbound",
    status: "SENT",
    email_headers: answers ? { answers } : {},
    ...over,
  });

const rows = () => [
  row("guest-in", { kind: "guest", mirrored_by_grant_id: GRANT, message_id: "<g1@mail>" }),
  row("vendor-in", { kind: "vendor" }),
  reply("guest-reply", "guest-in"),
  reply("guest-reply-by-header", null, { email_headers: { in_reply_to: "<g1@mail>" } }),
  reply("guest-queued", "guest-in", { status: "HOUSE_QUEUED" }),
  // A vendor thread a mislabel filed as guest: it answers a letter this grant never read.
  reply("mislabelled-vendor-reply", "vendor-in"),
  reply("vendor-reply", "vendor-in", { kind: "vendor" }),
  reply("unlinked-reply", null),
  reply("other-house-reply", "guest-in", { restaurant_id: "other" }),
];
const left = (t: Record<string, Row[]>) => t.procurement_conversations.map((r) => r.id);
const revoke = (db: DatabaseService, integrationId = "gmail_read_all") =>
  new RawMailRetentionService(db).sweepForRevokedGrant({
    connectionId: GRANT,
    restaurantId: HOUSE,
    ownerUserId: null,
    integrationId,
  });

describe("revoking gmail_read_all and the replies to the letters it read", () => {
  it("deletes a reply to a letter the grant read, by id and by Message-ID, whatever its status", async () => {
    const { db, tables } = world({ rows: rows() });
    await revoke(db);
    const kept = left(tables);
    for (const gone of ["guest-in", "guest-reply", "guest-reply-by-header", "guest-queued"]) {
      expect(kept).not.toContain(gone);
    }
  });

  it("keeps a vendor thread a mislabel filed as guest, a vendor reply, an unlinked reply and another house's", async () => {
    const { db, tables } = world({ rows: rows() });
    await revoke(db);
    expect(left(tables).sort()).toEqual(
      ["mislabelled-vendor-reply", "other-house-reply", "unlinked-reply", "vendor-in", "vendor-reply"].sort(),
    );
    const mislabelled = tables.procurement_conversations.find((r) => r.id === "mislabelled-vendor-reply")!;
    expect(mislabelled.raw_deleted_at).toBeNull();
  });

  it("says how many replies named no letter and were kept", async () => {
    const { db } = world({ rows: rows() });
    const run = await revoke(db);
    expect(run.says).toMatch(/1 sent reply to a team member or a guest name no letter they answer, so it was kept/);
  });

  it("a second live wide grant does not save a reply to a letter the revoked grant read", async () => {
    const { db, tables } = world({
      rows: rows(),
      connections: [{ id: "second", restaurant_id: HOUSE, integration_id: "gmail_read_all", revoked_at: null }],
    });
    await revoke(db);
    expect(left(tables)).not.toContain("guest-reply");
    expect(left(tables)).not.toContain("guest-in");
  });

  it("deletes all of 1,001 replies, past the 1,000-row read cap", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => reply(`bulk-${String(i).padStart(4, "0")}`, "guest-in"));
    const { db, tables } = world({ rows: [row("guest-in", { kind: "guest", mirrored_by_grant_id: GRANT }), ...many] });
    await revoke(db);
    expect(left(tables).filter((id) => id.startsWith("bulk-"))).toEqual([]);
  });

  it("revoking the vendor-only reading does not take the replies", async () => {
    const { db, tables } = world({ rows: rows() });
    await revoke(db, "gmail_read");
    expect(left(tables)).toContain("guest-reply");
  });

  it("says when the replies could not be read, and deletes nothing it could not name", async () => {
    const { db, tables } = world({ rows: rows(), failRepliesRead: true });
    const run = await revoke(db);
    expect(run.error).toMatch(/replies to the letters this connection read could NOT be read/);
    expect(left(tables)).toContain("guest-reply");
  });

  describe("the house's reply to a VENDOR letter the wide grant also read", () => {
    const vendorWorld = () => [
      row("vendor-v", { kind: "vendor", mirrored_by_grant_id: GRANT, message_id: "<v1@mail>" }),
      row("reply-r", {
        kind: "vendor",
        direction: "outbound",
        status: "SENT",
        message_text: "the house's own words to the vendor",
        email_headers: { answers: "vendor-v" },
      }),
    ];
    const standing = [{ id: "vendor-only", restaurant_id: HOUSE, integration_id: "gmail_read", revoked_at: null }];

    it("is left untouched and unstamped while the vendor-only reading is live", async () => {
      const { db, tables } = world({ rows: vendorWorld(), connections: standing });
      const run = await revoke(db);
      const r = tables.procurement_conversations.find((x) => x.id === "reply-r")!;
      expect(r.mirrored_by_grant_id).toBeNull();
      expect(r.raw_deleted_at).toBeNull();
      expect(r.message_text).toBe("the house's own words to the vendor");
      expect(run.says).toMatch(/\b1 vendor reply was kept/);
    });

    it("is left untouched when no vendor-only reading is live", async () => {
      const { db, tables } = world({ rows: vendorWorld() });
      await revoke(db);
      const r = tables.procurement_conversations.find((x) => x.id === "reply-r")!;
      expect(r.raw_deleted_at).toBeNull();
      expect(r.message_text).toBe("the house's own words to the vendor");
      expect(r.email_headers).toEqual({ answers: "vendor-v" });
    });
  });

  describe("the retention window deleting a team or guest letter whole", () => {
    const old = new Date(Date.now() - 100 * 86400000).toISOString();
    const windowRows = () => [
      row("guest-in", { kind: "guest", mirrored_by_grant_id: GRANT, message_id: "<g1@mail>", received_at: old }),
      reply("guest-reply", "guest-in"),
      reply("guest-reply-by-header", null, { email_headers: { in_reply_to: "<g1@mail>" } }),
      reply("unlinked-reply", null),
    ];
    const noArchive = { settingsFor: async () => ({ armed: false, mode: "off", says: "" }) } as any;
    const sweep = (db: DatabaseService) => new RawMailRetentionService(db, undefined, noArchive).sweepHouse(HOUSE);

    it("takes the house's replies to it in the same pass, so a later revoke has nothing to miss", async () => {
      const { db, tables } = world({ rows: windowRows(), windowDays: 30 });
      const run = await sweep(db);
      expect(left(tables)).toEqual(["unlinked-reply"]);
      expect(run.says).toMatch(/2 of the house's own sent replies to those letters went with them/);
      await revoke(db);
      expect(left(tables)).toEqual(["unlinked-reply"]);
    });

    it("holds the letter, and says why, when the replies to it could not be read", async () => {
      const { db, tables } = world({ rows: windowRows(), windowDays: 30, failRepliesRead: true });
      const run = await sweep(db);
      expect(left(tables)).toContain("guest-in");
      expect(left(tables)).toContain("guest-reply");
      expect(run.error).toMatch(/could NOT be read/);
    });
  });

  it("says when the count of replies naming no letter could not be read, instead of reporting none kept", async () => {
    const { db } = world({ rows: rows(), failStray: true });
    const run = await revoke(db);
    expect(run.error).toMatch(/name no letter could NOT be read \(stray timeout\)/);
    expect(run.says).not.toMatch(/name no letter they answer/);
  });

  describe("past PostgREST's 1,000-row cap on every read", () => {
    const standing = [{ id: "vendor-only", restaurant_id: HOUSE, integration_id: "gmail_read", revoked_at: null }];
    const guestReplies = (n: number) =>
      Array.from({ length: n }, (_, i) => reply(`bulk-${String(i).padStart(4, "0")}`, "guest-in"));

    it("1 guest letter and 1,001 replies, vendor-only reading live: every reply goes, none is relabelled or restamped", async () => {
      const { db, tables } = world({
        rows: [row("guest-in", { kind: "guest", mirrored_by_grant_id: GRANT }), ...guestReplies(1001)],
        connections: standing,
      });
      const run = await revoke(db);
      expect(left(tables)).toEqual([]);
      expect(tables.procurement_conversations.filter((r) => r.mirrored_by_grant_id === "vendor-only")).toEqual([]);
      expect(run.says).not.toMatch(/vendor repl/);
      expect(run.error).toBeNull();
    });

    it("1,001 letters the grant stored: all are found and deleted, not the first 1,000", async () => {
      const letters = Array.from({ length: 1001 }, (_, i) =>
        row(`g-${String(i).padStart(4, "0")}`, { kind: "guest", mirrored_by_grant_id: GRANT }),
      );
      const { db, tables } = world({ rows: letters });
      const run = await revoke(db);
      expect(left(tables)).toEqual([]);
      expect(run.deleted).toBe(1001);
    });

    it("1,001 vendor letters with the vendor-only reading live: all are kept and all are handed to it", async () => {
      const letters = Array.from({ length: 1001 }, (_, i) =>
        row(`v-${String(i).padStart(4, "0")}`, { kind: "vendor", mirrored_by_grant_id: GRANT }),
      );
      const { db, tables } = world({ rows: letters, connections: standing });
      await revoke(db);
      expect(tables.procurement_conversations.filter((r) => r.mirrored_by_grant_id === "vendor-only")).toHaveLength(1001);
    });
  });
});

/**
 * THE WINDOW SWEEP AND THE HOUSE'S OWN REPLIES TO PEOPLE (r106, #2153). While a
 * wide reading (`gmail_read_all`) is live, the house's own outbound replies to a
 * team member or a guest run out with the retention window, on the letter's own
 * clock (`sent_at`, else `created_at`). They carry no grant stamp, so only
 * `readOwnRepliesToPeople` finds them. Restored after the #2159 merge
 * (43fdad7ba) dropped the whole spec that covered it; the revoke-path tests of
 * that spec stay gone, because #2159 replaced by-kind revocation with
 * by-provenance (above).
 */
describe("the window sweep and the house's own replies to people", () => {
  const now = Date.now();
  const days = (n: number) => new Date(now - n * 86_400_000).toISOString();
  const noArchive = { settingsFor: async () => ({ armed: false, mode: "none", says: "" }) } as any;
  const sweep = (db: DatabaseService) => new RawMailRetentionService(db, undefined, noArchive).sweepHouse(HOUSE);
  const wide = [{ id: "live", restaurant_id: HOUSE, integration_id: "gmail_read_all", revoked_at: null }];
  const sent = (id: string, kind: string, at: number, over: Row = {}) =>
    row(id, { kind, direction: "outbound", status: "SENT", sent_at: days(at), created_at: days(at), ...over });
  const people = () => [
    sent("guest-old", "guest", 200),
    // never sent: the clock falls back to when the row was written
    row("team-old-unsent", { kind: "team", direction: "outbound", status: "HOUSE_FAILED", sent_at: null, created_at: days(150) }),
    // sent recently, written long ago: `sent_at` is the clock, so it stays
    sent("team-sent-late", "team", 5, { created_at: days(300) }),
    sent("guest-recent", "guest", 5),
    sent("vendor-reply", "vendor", 200),
    sent("other-house-old", "guest", 200, { restaurant_id: "other" }),
  ];

  it("deletes the expired replies to a guest or a team member and keeps a recent one, a vendor reply and another house's", async () => {
    const { db, tables } = world({ rows: people(), connections: wide, windowDays: 100 });
    const run = await sweep(db);
    expect(run.error).toBeNull();
    expect(left(tables).sort()).toEqual(["guest-recent", "other-house-old", "team-sent-late", "vendor-reply"].sort());
    const vendor = tables.procurement_conversations.find((r) => r.id === "vendor-reply")!;
    expect(vendor.raw_deleted_at).toBeNull();
  });

  it("leaves every reply alone when the house has no wide reading on", async () => {
    const { db, tables } = world({ rows: people(), windowDays: 100 });
    const run = await sweep(db);
    expect(run.error).toBeNull();
    expect(left(tables).sort()).toEqual(people().map((r) => r.id).sort());
  });

  it("a revoked wide reading is not a live one", async () => {
    const { db, tables } = world({
      rows: people(),
      connections: [{ ...wide[0], revoked_at: days(1) }],
      windowDays: 100,
    });
    await sweep(db);
    expect(left(tables)).toContain("guest-old");
  });

  it("says when the replies could not be read, and deletes nothing", async () => {
    const { db, tables } = world({ rows: people(), connections: wide, windowDays: 100, failOwnRepliesRead: true });
    const run = await sweep(db);
    expect(run.error).toMatch(/replies to team members and guests could not be read: replies timeout/);
    expect(run.deleted).toBe(0);
    expect(left(tables).sort()).toEqual(people().map((r) => r.id).sort());
  });

  it("says when whether a wide reading is on could not be read, and does not treat that as a no", async () => {
    const { db, tables } = world({ rows: people(), connections: wide, windowDays: 100, failConnectionsRead: true });
    const run = await sweep(db);
    expect(run.error).toMatch(/Whether this house has a wide reading on could not be read \(connections timeout\)/);
    // not looked at in this run: nothing of theirs went
    expect(left(tables)).toContain("guest-old");
    expect(left(tables)).toContain("team-old-unsent");
  });

  it("finds every expired reply past the 1,000-row page, not the first 1,000", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => sent(`bulk-${String(i).padStart(4, "0")}`, "guest", 200));
    const { db, tables } = world({ rows: [...many, sent("guest-recent", "guest", 5)], connections: wide, windowDays: 100 });
    const run = await sweep(db);
    expect(run.error).toBeNull();
    expect(left(tables)).toEqual(["guest-recent"]);
    expect(run.deleted).toBe(1001);
  });
});

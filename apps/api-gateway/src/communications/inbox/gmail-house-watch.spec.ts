/**
 * The daily watch for a pushed house mailbox (DD-r115-11, mail-r115-7 2b/3):
 * nothing while off or with no topic; the existing grant's token; only houses
 * that read; the profile address kept lower-cased; a failure kept in words.
 */
import { HouseInboxPushService, PUSH_OFF } from "./gmail-house-push.service";
import { HouseInboxWatchService } from "./gmail-house-watch.service";

const HOUSE = "a0000000-0000-4000-8000-000000000001";
const CONN = "c0000000-0000-4000-8000-000000000001";

type Call = { table?: string; ops: [string, ...unknown[]][] };

function make(opts: { flag?: string; config?: Record<string, string>; tables?: Record<string, { data?: unknown; error?: unknown }> }) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const b: any = {};
    for (const op of ["select", "in", "is", "eq", "update", "upsert"]) {
      b[op] = (...a: unknown[]) => {
        call.ops.push([op, ...a]);
        return b;
      };
    }
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve(opts.tables?.[table] ?? { data: [], error: null }).then(res, rej);
    return b;
  };
  const values: Record<string, string> = { GMAIL_HOUSE_PUSH: opts.flag ?? "true", ...(opts.config ?? {}) };
  const config = { get: (k: string) => values[k] };
  const db = { client: { from, rpc: jest.fn() } };
  const inbox = { isEnabled: jest.fn(async () => true), readPushed: jest.fn() };
  const oauth = { getAccessToken: jest.fn(async () => "tok") };
  const push = new HouseInboxPushService(config as any, {} as any, db as any, inbox as any);
  const svc = new HouseInboxWatchService(config as any, db as any, inbox as any, oauth as any, push);
  return { svc, db: { calls }, inbox, oauth };
}

const watchUpdates = (db: { calls: Call[] }) =>
  db.calls.filter((c) => c.table === "house_inbox_watches" && c.ops.some(([o]) => o === "update"));

describe("the daily watch", () => {
  const TOPIC = "projects/p/topics/house-mail";
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const grant = { id: CONN, user_id: "u1", restaurant_id: HOUSE, integration_id: "gmail_read" };

  it("makes nothing when off, or with no topic", async () => {
    global.fetch = jest.fn() as any;
    const off = make({ flag: "", config: { GMAIL_HOUSE_PUSH: "", GMAIL_HOUSE_PUSH_TOPIC: TOPIC } });
    expect((await off.svc.renewWatches()).skipped).toBe(PUSH_OFF);
    const noTopic = make({});
    expect((await noTopic.svc.renewWatches()).skipped).toMatch(/names no Pub\/Sub topic/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("watches a reading house's grant with its existing token, keeping the profile address lower-cased", async () => {
    const calls: [string, any][] = [];
    global.fetch = jest.fn(async (url: string, init: any) => {
      calls.push([url, init]);
      const body = url.endsWith("/profile") ? { emailAddress: "Orders@House.test" } : { historyId: "777", expiration: String(Date.parse("2026-12-19T00:00:00Z")) };
      return { ok: true, status: 200, json: async () => body } as any;
    }) as any;
    const { svc, db, oauth } = make({ config: { GMAIL_HOUSE_PUSH_TOPIC: TOPIC }, tables: { integration_oauth_connections: { data: [grant], error: null }, house_inbox_watches: { data: [], error: null } } });
    const run = await svc.renewWatches(Date.parse("2026-12-12T00:00:00Z"));
    expect(run).toEqual({ skipped: null, renewed: 1, failed: [] });
    expect(oauth.getAccessToken).toHaveBeenCalledWith("u1", HOUSE, "gmail_read");
    expect(JSON.parse(calls[1][1].body)).toEqual({ topicName: TOPIC, labelIds: ["INBOX"], labelFilterBehavior: "include" });
    const up = db.calls.find((c) => c.ops.some(([o]) => o === "upsert"))!.ops.find(([o]) => o === "upsert")!;
    expect(up[1]).toMatchObject({ connection_id: CONN, restaurant_id: HOUSE, account_email: "orders@house.test", watch_history_id: "777", watch_expires_at: "2026-12-19T00:00:00.000Z", push_error: null });
  });

  it("leaves a watch that lapses in more than 48 h, and a house whose reading is off", async () => {
    global.fetch = jest.fn() as any;
    const far = make({ config: { GMAIL_HOUSE_PUSH_TOPIC: TOPIC }, tables: { integration_oauth_connections: { data: [grant], error: null }, house_inbox_watches: { data: [{ connection_id: CONN, watch_expires_at: "2026-12-16T00:00:00Z" }], error: null } } });
    expect((await far.svc.renewWatches(Date.parse("2026-12-12T00:00:00Z"))).renewed).toBe(0);
    const offHouse = make({ config: { GMAIL_HOUSE_PUSH_TOPIC: TOPIC }, tables: { integration_oauth_connections: { data: [grant], error: null }, house_inbox_watches: { data: [], error: null } } });
    offHouse.inbox.isEnabled.mockResolvedValue(false);
    expect((await offHouse.svc.renewWatches()).renewed).toBe(0);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("a failed watch says so in words and keeps it on the row", async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 403, json: async () => ({}) })) as any;
    const { svc, db } = make({ config: { GMAIL_HOUSE_PUSH_TOPIC: TOPIC }, tables: { integration_oauth_connections: { data: [grant], error: null }, house_inbox_watches: { data: [{ connection_id: CONN, watch_expires_at: "2026-12-12T10:00:00Z" }], error: null } } });
    const run = await svc.renewWatches(Date.parse("2026-12-12T00:00:00Z"));
    expect(run.failed[0].says).toMatch(/could not be watched: Gmail answered 403.*5-minute read still runs/);
    expect(watchUpdates(db)).toHaveLength(1);
  });
});


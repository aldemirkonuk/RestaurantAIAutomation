/**
 * Gmail push for the house inbox (DD-r115-11, mail-r115-7 2/3). Pins: only a
 * verified push for a watched mailbox reads; what can never succeed is
 * answered 200 and logged without its contents; a redelivery reads nothing; a fresh push reads that grant only,
 * under its own house; the house subscription's token is not the shared one's.
 * The SQL half (house_inbox_push_seen) is pinned by its pgtest.
 */
import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { GmailPushAuthService } from "../gmail-push-auth.service";
import {
  HouseInboxPushService,
  PUSH_NO_MAILBOX,
  PUSH_OFF,
  PUSH_UNKNOWN_MAILBOX,
  PUSH_UNVERIFIED,
  parseEnvelope,
} from "./gmail-house-push.service";
import { HouseInboxService } from "./house-inbox.service";

const HOUSE = "a0000000-0000-4000-8000-000000000001";
const CONN = "c0000000-0000-4000-8000-000000000001";
const envelope = (o: Record<string, unknown>) => ({
  message: { data: Buffer.from(JSON.stringify(o)).toString("base64"), messageId: "m1" },
  subscription: "projects/p/subscriptions/s",
});
const PUSH = envelope({ emailAddress: "Orders@House.test", historyId: 12345 });

type Call = { table?: string; fn?: string; args?: unknown; ops: [string, ...unknown[]][] };

function fakeDb(answers: { rpc?: { data?: unknown; error?: unknown }; tables?: Record<string, { data?: unknown; error?: unknown }> }) {
  const calls: Call[] = [];
  const builder = (table: string) => {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const b: any = {};
    for (const op of ["select", "in", "is", "eq", "update", "upsert", "order"]) {
      b[op] = (...a: unknown[]) => {
        call.ops.push([op, ...a]);
        return b;
      };
    }
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve(answers.tables?.[table] ?? { data: [], error: null }).then(res, rej);
    return b;
  };
  return {
    calls,
    client: {
      from: builder,
      rpc: jest.fn(async (fn: string, args: unknown) => {
        calls.push({ fn, args, ops: [] });
        return answers.rpc ?? { data: [], error: null };
      }),
    },
  };
}

function make(opts: {
  flag?: string;
  verified?: boolean;
  rpc?: { data?: unknown; error?: unknown };
  tables?: Record<string, { data?: unknown; error?: unknown }>;
  outcomes?: unknown[];
  readThrows?: boolean;
  config?: Record<string, string>;
}) {
  const db = fakeDb({ rpc: opts.rpc, tables: opts.tables });
  const config = { get: (k: string) => ({ GMAIL_HOUSE_PUSH: opts.flag ?? "true", ...(opts.config ?? {}) } as Record<string, string>)[k] };
  const auth = { verifyHousePushRequest: jest.fn(async () => opts.verified ?? true) };
  const inbox = {
    readPushed: jest.fn(async () => {
      if (opts.readThrows) throw new Error("gmail down");
      return opts.outcomes ?? [{ outcome: "read", says: "ok" }];
    }),
    isEnabled: jest.fn(async () => true),
  };
  const svc = new HouseInboxPushService(config as any, auth as any, db as any, inbox as any);
  return { svc, db, auth, inbox };
}

const rpcCalls = (db: ReturnType<typeof fakeDb>) => db.calls.filter((c) => c.fn);
const warned = (svc: HouseInboxPushService) => jest.spyOn((svc as any).logger, "warn").mockImplementation(() => undefined);
const watchUpdates = (db: ReturnType<typeof fakeDb>) =>
  db.calls.filter((c) => c.table === "house_inbox_watches" && c.ops.some(([o]) => o === "update"));

describe("POST /communications/webhooks/gmail-house refuses before it reads", () => {
  it("switched off (the default): 404, no token check, no read", async () => {
    const { svc, auth, inbox, db } = make({ flag: undefined, config: { GMAIL_HOUSE_PUSH: "" } });
    await expect(svc.handle("Bearer t", PUSH)).rejects.toEqual(new NotFoundException(PUSH_OFF));
    expect(auth.verifyHousePushRequest).not.toHaveBeenCalled();
    expect(rpcCalls(db)).toHaveLength(0);
    expect(inbox.readPushed).not.toHaveBeenCalled();
  });

  it("an unverified push: 401 in words, nothing recorded, nothing read", async () => {
    const { svc, inbox, db } = make({ verified: false });
    await expect(svc.handle("Bearer forged", PUSH)).rejects.toEqual(new UnauthorizedException(PUSH_UNVERIFIED));
    expect(rpcCalls(db)).toHaveLength(0);
    expect(inbox.readPushed).not.toHaveBeenCalled();
  });

  it("a verified push naming no mailbox or no history: 200 'malformed', logged without its contents", async () => {
    for (const body of [{}, envelope({ historyId: 1 }), envelope({ emailAddress: "x@y.test" }), envelope({ emailAddress: "x@y.test", historyId: "1; drop" }), { message: { data: "%%%" } }]) {
      const { svc, inbox, db } = make({});
      const logged = warned(svc);
      expect((await svc.handle("Bearer t", body)).answer).toEqual({ outcome: "malformed", grants: 0, says: PUSH_NO_MAILBOX });
      expect(logged.mock.calls).toEqual([["house push acknowledged, not read: malformed"]]);
      expect(rpcCalls(db)).toHaveLength(0);
      expect(inbox.readPushed).not.toHaveBeenCalled();
    }
  });

  it("a mailbox no house watches: 200 'unknown_mailbox', never read or named in the log", async () => {
    const { svc, inbox, db } = make({ rpc: { data: [], error: null } });
    const logged = warned(svc);
    expect((await svc.handle("Bearer t", PUSH)).answer).toEqual({ outcome: "unknown_mailbox", grants: 0, says: PUSH_UNKNOWN_MAILBOX });
    expect(logged.mock.calls).toEqual([["house push acknowledged, not read: unknown_mailbox"]]);
    expect(rpcCalls(db)[0].args).toEqual({ p_account_email: "orders@house.test", p_history_id: "12345" });
    expect(inbox.readPushed).not.toHaveBeenCalled();
  });

  it("the push cannot be recorded: 503 (Pub/Sub retries), nothing read", async () => {
    const { svc, inbox } = make({ rpc: { data: null, error: { message: "down" } } });
    await expect(svc.handle("Bearer t", PUSH)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(inbox.readPushed).not.toHaveBeenCalled();
  });
});

describe("a verified push for a watched mailbox", () => {
  it("a replay (seen before): 200 'replay', nothing read", async () => {
    const { svc, inbox } = make({ rpc: { data: [{ connection_id: CONN, restaurant_id: HOUSE, fresh: false }], error: null } });
    const { answer, reads } = await svc.handle("Bearer t", PUSH);
    await reads;
    expect(answer.outcome).toBe("replay");
    expect(inbox.readPushed).not.toHaveBeenCalled();
  });

  it("fresh: reads that grant under its own house, then clears the watch's failure", async () => {
    const { svc, inbox, db } = make({ rpc: { data: [{ connection_id: CONN, restaurant_id: HOUSE, fresh: true }], error: null } });
    const { answer, reads } = await svc.handle("Bearer t", PUSH);
    await reads;
    expect(answer).toEqual({ outcome: "reading", grants: 1, says: "Reading the mailbox now." });
    expect(inbox.readPushed).toHaveBeenCalledTimes(1);
    expect(inbox.readPushed).toHaveBeenCalledWith(CONN, HOUSE);
    const u = watchUpdates(db)[0];
    expect(u.ops.find(([o]) => o === "update")?.[1]).toMatchObject({ push_error: null });
    expect(u.ops).toContainEqual(["eq", "connection_id", CONN]);
  });

  it("only the fresh grants of a shared mailbox are read", async () => {
    const other = "c0000000-0000-4000-8000-000000000002";
    const { svc, inbox } = make({
      rpc: { data: [{ connection_id: CONN, restaurant_id: HOUSE, fresh: false }, { connection_id: other, restaurant_id: "b", fresh: true }], error: null },
    });
    await (await svc.handle("Bearer t", PUSH)).reads;
    expect(inbox.readPushed.mock.calls).toEqual([[other, "b"]]);
  });

  it("a read that fails is kept in words on the watch, never dropped", async () => {
    const { svc, db } = make({
      rpc: { data: [{ connection_id: CONN, restaurant_id: HOUSE, fresh: true }], error: null },
      outcomes: [{ outcome: "error", says: "The vendor book could not be read." }],
    });
    await (await svc.handle("Bearer t", PUSH)).reads;
    expect(watchUpdates(db)[0].ops.find(([o]) => o === "update")?.[1]).toMatchObject({ push_error: "The vendor book could not be read." });
  });

  it("a read that throws, or a grant gone since the push, says so too", async () => {
    for (const o of [{ readThrows: true }, { outcomes: [] }]) {
      const { svc, db } = make({ rpc: { data: [{ connection_id: CONN, restaurant_id: HOUSE, fresh: true }], error: null }, ...o });
      await (await svc.handle("Bearer t", PUSH)).reads;
      const said = watchUpdates(db)[0].ops.find(([op]) => op === "update")?.[1] as { push_error: string };
      expect(said.push_error).toMatch(/failed|no longer/);
    }
  });
});

describe("parseEnvelope", () => {
  it("lower-cases and trims the address; keeps a long history id as a string", () => {
    expect(parseEnvelope(envelope({ emailAddress: " A@B.test ", historyId: "9007199254740993" }))).toEqual({
      email: "a@b.test",
      historyId: "9007199254740993",
    });
  });
});

describe("the house subscription's token is its own", () => {
  const HOUSE_AUD = "https://api.example.com/api/v1/communications/webhooks/gmail-house";
  const HOUSE_SA = "house-push@p.iam.gserviceaccount.com";
  const SHARED = { GMAIL_PUBSUB_AUDIENCE: "https://api.example.com/api/v1/communications/webhooks/gmail", GMAIL_PUBSUB_SERVICE_ACCOUNT: "gmail-push@p.iam.gserviceaccount.com" };
  const svcWith = (config: Record<string, string>, payload: unknown) => {
    const s = new GmailPushAuthService({ get: (k: string) => config[k] } as any);
    const verifyIdToken = jest.fn(async () => ({ getPayload: () => payload }));
    (s as any).oauthClient = { verifyIdToken };
    return { s, verifyIdToken };
  };

  it("refuses when only the shared mailbox's subscription is configured", async () => {
    const { s, verifyIdToken } = svcWith(SHARED, { email: SHARED.GMAIL_PUBSUB_SERVICE_ACCOUNT, email_verified: true });
    await expect(s.verifyHousePushRequest("Bearer t")).resolves.toBe(false);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it("accepts the house subscription's token, checked against the house audience", async () => {
    const { s, verifyIdToken } = svcWith({ ...SHARED, GMAIL_HOUSE_PUSH_AUDIENCE: HOUSE_AUD, GMAIL_HOUSE_PUSH_SERVICE_ACCOUNT: HOUSE_SA }, { email: HOUSE_SA, email_verified: true });
    await expect(s.verifyHousePushRequest("Bearer t")).resolves.toBe(true);
    expect(verifyIdToken).toHaveBeenCalledWith({ idToken: "t", audience: HOUSE_AUD });
  });

  it("refuses a token from the shared push account on the house route", async () => {
    const { s } = svcWith({ ...SHARED, GMAIL_HOUSE_PUSH_AUDIENCE: HOUSE_AUD, GMAIL_HOUSE_PUSH_SERVICE_ACCOUNT: HOUSE_SA }, { email: SHARED.GMAIL_PUBSUB_SERVICE_ACCOUNT, email_verified: true });
    await expect(s.verifyHousePushRequest("Bearer t")).resolves.toBe(false);
  });

  it("refuses with no bearer token", async () => {
    const { s } = svcWith({ GMAIL_HOUSE_PUSH_AUDIENCE: HOUSE_AUD, GMAIL_HOUSE_PUSH_SERVICE_ACCOUNT: HOUSE_SA }, { email: HOUSE_SA, email_verified: true });
    await expect(s.verifyHousePushRequest(undefined)).resolves.toBe(false);
  });
});

describe("readPushed reads one live grant of one house", () => {
  it("filters by the grant, its house, the reading ids and not revoked", async () => {
    const db = fakeDb({ tables: { integration_oauth_connections: { data: [], error: null } } });
    const inbox = new HouseInboxService({ client: db.client } as any, {} as any, {} as any, {} as any);
    await expect(inbox.readPushed(CONN, HOUSE)).resolves.toEqual([]);
    const ops = db.calls.find((c) => c.table === "integration_oauth_connections")!.ops;
    expect(ops).toContainEqual(["eq", "id", CONN]);
    expect(ops).toContainEqual(["eq", "restaurant_id", HOUSE]);
    expect(ops).toContainEqual(["is", "revoked_at", null]);
    expect(ops).toContainEqual(["in", "integration_id", ["gmail_read", "gmail_read_all"]]);
  });
});

describe("the route hands the push to the service and answers before the read ends", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { CommunicationsController } = require("../communications.controller");
  const ctl = (push: unknown) =>
    new CommunicationsController(null, null, null, null, null, { get: () => "" }, null, null, undefined, push);

  it("passes the bearer header and the envelope, returns the service's answer", async () => {
    let finish: () => void = () => undefined;
    const reads = new Promise<void>((r) => (finish = r));
    const handle = jest.fn(async () => ({ answer: { outcome: "reading", grants: 1, says: "Reading the mailbox now." }, reads }));
    await expect(ctl({ handle }).handleGmailHousePush(PUSH, "Bearer t")).resolves.toEqual({ outcome: "reading", grants: 1, says: "Reading the mailbox now." });
    expect(handle).toHaveBeenCalledWith("Bearer t", PUSH);
    finish();
  });

  it("with no push service wired: 404 in words", async () => {
    await expect(ctl(undefined).handleGmailHousePush(PUSH, "Bearer t")).rejects.toEqual(new NotFoundException(PUSH_OFF));
  });
});

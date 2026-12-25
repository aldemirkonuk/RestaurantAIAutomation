/**
 * No inbound letter is skipped because the push cursor jumped past it: not by a
 * deploy or renewal, not by an expired history, not by a failed hand-over.
 */
jest.mock("googleapis", () => ({ google: {} }));

import { Logger } from "@nestjs/common";
import { CommunicationsController } from "./communications.controller";
import { GmailWatchService } from "./gmail-watch.service";

const KEY = "gmail:watch:historyId";

function build(stored: string | null, gmail: Record<string, any> = {}) {
  const store = new Map<string, unknown>(stored ? [[KEY, stored]] : []);
  const cache = {
    set: jest.fn(async (k: string, v: unknown) => void store.set(k, v)),
    get: jest.fn(async (k: string) => store.get(k) ?? null),
  };
  const svc = new GmailWatchService({ get: () => undefined } as any, cache as any);
  (svc as any).isConfigured = true;
  (svc as any).gmail = {
    users: {
      watch: async () => ({ data: { historyId: "900", expiration: "1" } }),
      ...gmail,
    },
  };
  return { svc, store, cache };
}

const expired = {
  list: async () => {
    throw Object.assign(new Error("Not Found"), { code: 404 });
  },
};

describe("the Gmail push cursor never skips a letter", () => {
  beforeEach(() => {
    for (const m of ["log", "warn", "error"] as const)
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("a deploy or renewal keeps the stored cursor and refreshes its life", async () => {
    const { svc, store, cache } = build("500");
    await svc.startWatch();
    expect(store.get(KEY)).toBe("500");
    expect(cache.set).toHaveBeenCalledWith(KEY, "500", 604800);
  });

  it("a first start with no cursor begins at the mailbox's current point", async () => {
    const { svc, store } = build(null);
    await svc.startWatch();
    expect(store.get(KEY)).toBe("900");
  });

  it("an expired history reads the last 7 days, oldest first, then moves on", async () => {
    const list = jest.fn(async (p: any) =>
      p.pageToken
        ? { data: { messages: [{ id: "old" }] } }
        : { data: { messages: [{ id: "new" }], nextPageToken: "2" } },
    );
    const { svc, store } = build("1", {
      history: expired,
      messages: { list, get: async ({ id }: any) => ({ data: { id } }) },
    });
    const out = await svc.fetchNewMessages("1");
    expect(out.map((m) => m.id)).toEqual(["old", "new"]);
    expect(list.mock.calls[0][0]).toMatchObject({
      labelIds: ["INBOX"],
      q: "newer_than:7d",
    });
    expect(store.get(KEY)).toBe("900");
  });

  it("a failed recovery keeps the old cursor, so the next push tries again", async () => {
    const { svc, store } = build("1", {
      history: expired,
      messages: {
        list: async () => {
          throw new Error("503");
        },
      },
    });
    expect(await svc.fetchNewMessages("1")).toEqual([]);
    expect(store.get(KEY)).toBe("1");
  });

  function pushed(letters: any[], publishEvent: () => Promise<void>) {
    const updateHistoryId = jest.fn(async (_id: string) => undefined);
    const query: any = new Proxy(
      {},
      {
        get: (_t, k) =>
          k === "then"
            ? (ok: any) => Promise.resolve({ data: null, error: null }).then(ok)
            : () => query,
      },
    );
    const controller = new CommunicationsController(
      {} as any,
      { getSenderEmail: () => "us@house.example" } as any,
      {} as any,
      {
        isReady: () => true,
        getLastHistoryId: async () => "7",
        fetchNewMessages: async () => letters,
        updateHistoryId,
      } as any,
      { publishEvent } as any,
      { get: () => undefined } as any,
      { supabase: { from: () => query } } as any,
      { verifyPushRequest: async () => true } as any,
    );
    const data = Buffer.from(JSON.stringify({ historyId: 9 })).toString("base64");
    return {
      updateHistoryId,
      run: () => controller.handleGmailWebhook({ message: { data } }, "Bearer t"),
    };
  }
  const letter = (id: string) => ({
    id,
    payload: { headers: [{ name: "From", value: "v@vendor.example" }] },
  });

  it("a letter that could not be published puts the cursor back", async () => {
    const p = pushed([letter("g1")], async () => {
      throw new Error("broker down");
    });
    await p.run();
    expect(p.updateHistoryId.mock.calls).toEqual([["7"]]);
  });

  it("a letter handed on leaves the cursor where the fetch put it", async () => {
    const p = pushed([letter("g1")], async () => undefined);
    await p.run();
    expect(p.updateHistoryId).not.toHaveBeenCalled();
  });

  it("a letter that cannot be read puts the cursor back and does not stop the next one", async () => {
    const unreadable = {
      id: "g1",
      get payload(): never {
        throw new Error("bad letter");
      },
    };
    const publishEvent = jest.fn(async () => undefined);
    const p = pushed([unreadable, letter("g2")], publishEvent);
    expect(await p.run()).toMatchObject({ status: "processed" });
    expect(publishEvent).toHaveBeenCalledTimes(1);
    expect(p.updateHistoryId.mock.calls).toEqual([["7"]]);
  });
});

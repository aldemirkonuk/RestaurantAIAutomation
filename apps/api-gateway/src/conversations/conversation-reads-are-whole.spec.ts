/**
 * The conversation reads answer for every letter, not for the first 1,000 rows
 * PostgREST returns, and an approval seals the words the agent will send.
 */
import { ConversationsController } from "./conversations.controller";
import {
  ConversationsService,
  conversationApproveSealArgs,
} from "./conversations.service";

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const USER = { userId: "u1", restaurantId: HOUSE } as any;

/** Answers like PostgREST: at most 1,000 rows, whatever was asked. */
function cappedDb(rows: any[], single: any = null) {
  const orders: string[] = [];
  const db = {
    rpc: async () => ({
      data: [{ thread_key: "t1", total_threads: 1, message_count: rows.length }],
      error: null,
    }),
    from: () => {
      let after = "";
      let max = 1000;
      const b: any = {};
      for (const m of ["select", "eq", "in", "or", "ilike"]) b[m] = () => b;
      b.order = (c: string) => (orders.push(c), b);
      b.gt = (_c: string, v: string) => ((after = v), b);
      b.limit = (n: number) => ((max = Math.min(n, 1000)), b);
      b.range = (from: number, to: number) => ((max = to - from + 1), b);
      b.maybeSingle = async () => ({ data: single, error: null });
      b.then = (ok: any) => {
        const left = rows.filter((r) => r.id > after);
        return ok({ data: left.slice(0, max), count: left.length, error: null });
      };
      return b;
    },
  };
  return { db, orders };
}

const letters = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `m${String(i).padStart(5, "0")}`,
    channel: "email",
    direction: "inbound",
    thread_key: "t1",
    created_at: new Date(Date.UTC(2026, 0, 1, 0, n - i)).toISOString(),
  }));

const PAGE = { restaurantId: HOUSE, callerRole: "owner", page: 1, limit: 20, sortBy: "created_at", sortOrder: "desc" as const };

describe("conversation reads are whole", () => {
  it("counts every letter in the overview", async () => {
    const service = new ConversationsService({ supabase: cappedDb(letters(1500)).db } as any);
    const stats = await service.getStats(HOUSE);
    expect(stats.total).toBe(1500);
    expect(stats.byChannel).toEqual({ email: 1500 });
  });

  it("returns every letter of the threads on the page, newest first", async () => {
    const service = new ConversationsService({ supabase: cappedDb(letters(1500)).db } as any);
    const out = await service.listConversationThreads(PAGE);
    expect(out.conversations).toHaveLength(1500);
    const at = out.conversations.map((c) => c.created_at);
    expect(at).toEqual([...at].sort().reverse());
  });

  it("breaks ties by id, so a letter cannot fall between two pages", async () => {
    const { db, orders } = cappedDb(letters(3));
    await new ConversationsService({ supabase: db } as any).listConversations(PAGE);
    expect(orders).toEqual(["created_at", "id"]);
  });
});

describe("the conversation routes read their own question", () => {
  const controller = (service: any) => {
    const c = new ConversationsController(service);
    for (const m of ["log", "error"])
      jest.spyOn((c as any).logger, m).mockImplementation(() => undefined);
    return c;
  };

  it("an unknown direction on /threads is a 400, as it is on the list", async () => {
    const c = controller(new ConversationsService({ supabase: cappedDb([]).db } as any));
    await expect(
      c.listConversationThreads(USER, "owner", undefined, undefined, undefined, undefined, "sideways"),
    ).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    ["abc", "abc", 1, 20],
    ["-3", "99999", 1, 100],
    ["2", "50", 2, 50],
  ])("page %s and limit %s become %i and %i", async (page, limit, p, l) => {
    const listConversations = jest.fn(async (_o: any) => ({}));
    const c = controller({ listConversations });
    const none = Array(14).fill(undefined) as [];
    await (c.listConversations as any)(USER, "owner", ...none, page, limit);
    expect(listConversations.mock.calls[0][0]).toMatchObject({ page: p, limit: l });
  });

  it("names the vendor of a single conversation", async () => {
    const providers = { id: "p1", name: "Premium Wine" };
    const c = controller({ getConversation: async () => ({ id: CONV, providers }) });
    expect((await c.getConversation(USER, "owner", CONV)).provider).toEqual(providers);
  });
});

describe("an approval seals the words that will be sent", () => {
  it.each([
    [undefined, "The saved edit"],
    ["A newer edit", "A newer edit"],
  ])("with %s in hand, seals %s", async (modified, message) => {
    const row = {
      id: CONV,
      message_text: "The agent's words",
      manager_approved_message: "The saved edit",
      providers: { contact_email: "v@vendor.example" },
    };
    const issue = jest.fn(async (_i: any) => ({ challenge: "c", expiresAt: "", action: "a" }));
    const service = new ConversationsService(
      { supabase: cappedDb([], row).db } as any,
      { issue } as any,
      { assertMaySend: async () => ({}) } as any,
    );
    await service.issueApproveSeal(CONV, HOUSE, "u1", modified);
    expect(issue.mock.calls[0][0].args).toEqual(
      conversationApproveSealArgs({ conversationId: CONV, message, to: "v@vendor.example" }),
    );
  });
});

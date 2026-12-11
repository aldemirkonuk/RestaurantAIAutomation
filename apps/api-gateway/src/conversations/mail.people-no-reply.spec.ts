/**
 * Clear many waiting people at once (r114 mail-gap g4) at the HTTP seam:
 * POST /mail/people/no-reply-needed {keys} and DELETE with {ids} (Undo).
 *
 * The real MailController and MailService run; the guard sets request.user and
 * the database records every RPC. What is marked (the list's own waiting rule,
 * this house only, past the 1000-row cap) is proven in SQL:
 * supabase/tests/20291211120000_many_waiting_people_need_no_reply_at_once_test.sql.
 */
import { ExecutionContext, INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { AddressInfo } from "net";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { DatabaseService } from "../database/database.service";
import { MailController } from "./mail.controller";
import { MailService } from "./mail.service";

const HOUSE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "d0000000-0000-4000-8000-0000000000aa";
const V1 = "c0000000-0000-4000-8000-000000000001";
const V2 = "c0000000-0000-4000-8000-000000000002";
const OTHER = "c0000000-0000-4000-8000-0000000000ff";
const L = (n: number) => `e8000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Rpc = { name: string; payload: any };
let rpcs: Rpc[] = [];
let answer: (r: Rpc) => { data: unknown; error: { message: string } | null };

const db = {
  supabase: {
    rpc: (name: string, payload: any) => {
      const r = { name, payload };
      rpcs.push(r);
      return Promise.resolve(answer(r));
    },
  },
};

let app: INestApplication;
let base = "";

async function call(
  method: "POST" | "DELETE",
  body: unknown,
  as: { house?: string; role?: string | null } = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  headers["x-test-house"] = as.house ?? HOUSE_A;
  if (as.role !== null) headers["x-test-role"] = as.role ?? "owner";
  const res = await fetch(`${base}/mail/people/no-reply-needed`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [MailController],
    providers: [
      MailService,
      { provide: DatabaseService, useValue: db },
      { provide: ConfigService, useValue: { get: () => undefined } },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (ctx: ExecutionContext) => {
        const req = ctx.switchToHttp().getRequest();
        req.user = {
          userId: USER,
          restaurantId: req.headers["x-test-house"],
          ...(req.headers["x-test-role"] === undefined ? {} : { role: req.headers["x-test-role"] }),
        };
        return true;
      },
    })
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
});

beforeEach(() => {
  rpcs = [];
  answer = (r) =>
    r.name === "mail_people_mark_no_reply"
      ? { data: { [V1]: [L(1), L(2)], [V2]: [L(3)] }, error: null }
      : { data: r.payload.p_conversation_ids, error: null };
});

describe("POST /mail/people/no-reply-needed", () => {
  it.each(["owner", "manager"])("%s marks the chosen vendors in the token's house, as the token's person", async (role) => {
    const res = await call("POST", { keys: [`vendor:${V1}`, `vendor:${V2.toUpperCase()}`, `vendor:${V1}`] }, { role });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ marked: { [`vendor:${V1}`]: [L(1), L(2)], [`vendor:${V2}`]: [L(3)] }, people: 2 });
    expect(rpcs).toEqual([
      {
        name: "mail_people_mark_no_reply",
        payload: { p_restaurant_id: HOUSE_A, p_provider_ids: [V1, V2], p_marked_by: USER },
      },
    ]);
  });

  it.each(["staff", "server", null])("role %s is refused before any read", async (role) => {
    const res = await call("POST", { keys: [`vendor:${V1}`] }, { role });
    expect(res.status).toBe(403);
    expect(rpcs).toEqual([]);
  });

  it("team and guest keys and junk are ignored, not sent", async () => {
    const res = await call("POST", { keys: ["team:a@b.c", "guest:g@h.i", "vendor:nope", 7, `others:${V1}`] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ marked: {}, people: 0 });
    expect(rpcs).toEqual([]);
  });

  it("an answer naming a vendor that was not asked for is not believed", async () => {
    answer = () => ({ data: { [V1]: [L(1)], [OTHER]: [L(9)] }, error: null });
    const res = await call("POST", { keys: [`vendor:${V1}`] });
    expect(res.body).toEqual({ marked: { [`vendor:${V1}`]: [L(1)] }, people: 1 });
  });

  it("every id comes back, past 1000 for one person", async () => {
    const many = Array.from({ length: 1100 }, (_, i) => L(i + 1));
    answer = () => ({ data: { [V1]: many }, error: null });
    const res = await call("POST", { keys: [`vendor:${V1}`] });
    expect(res.body.marked[`vendor:${V1}`]).toHaveLength(1100);
  });

  it.each([[[]], [Array.from({ length: 51 }, () => `vendor:${V1}`)], ["vendor:x"]])("refuses %#: none, more than 50, not a list", async (keys) => {
    const res = await call("POST", { keys });
    expect(res.status).toBe(400);
    expect(rpcs).toEqual([]);
  });

  it("a failed write says nothing changed", async () => {
    answer = () => ({ data: null, error: { message: "boom" } });
    const res = await call("POST", { keys: [`vendor:${V1}`] });
    expect(res.status).toBe(503);
  });
});

describe("DELETE /mail/people/no-reply-needed (Undo)", () => {
  it("takes back exactly the ids named, in the token's house", async () => {
    const res = await call("DELETE", { ids: [L(1), L(2), L(1).toUpperCase(), "junk"] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ unmarked: [L(1), L(2)] });
    expect(rpcs).toEqual([
      { name: "mail_people_unmark_no_reply", payload: { p_restaurant_id: HOUSE_A, p_conversation_ids: [L(1), L(2)] } },
    ]);
  });

  it("staff are refused", async () => {
    expect((await call("DELETE", { ids: [L(1)] }, { role: "staff" })).status).toBe(403);
    expect(rpcs).toEqual([]);
  });

  it("nothing named is a 400", async () => {
    expect((await call("DELETE", { ids: [] })).status).toBe(400);
    expect((await call("DELETE", { ids: ["junk"] })).status).toBe(400);
    expect(rpcs).toEqual([]);
  });
});

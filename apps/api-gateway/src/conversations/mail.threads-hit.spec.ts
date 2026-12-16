/**
 * A search lands on the words it found (r114 mail-gap g1) at the HTTP seam:
 * GET /mail/threads?q= marks each row `hit` and names every hit thread of the
 * person in `hits`, read through mail_thread_hit_keys with the caller's
 * withholding. What is a hit (staff: inbound only; drafts, auto-replies and
 * other houses never) is proven in SQL:
 * supabase/tests/20291211120100_a_mail_search_names_the_threads_that_hold_the_words_test.sql.
 */
import { ExecutionContext, INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { AddressInfo } from "net";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { DatabaseService } from "../database/database.service";
import { MailController } from "./mail.controller";
import { MailService } from "./mail.service";

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VENDOR = "c0000000-0000-4000-8000-000000000001";

type Read = { kind: "rpc" | "from"; name: string; payload?: any };
let reads: Read[] = [];
let hitAnswer: { data: unknown; error: { message: string } | null } = { data: [], error: null };
const threadRow = (key: string, at: string) => ({
  thread_key: key,
  subject: key,
  message_count: 1,
  letter_count: 1,
  last_at: at,
  last_direction: "outbound",
  waiting: false,
});
const THREADS = [threadRow("gm:a", "2026-12-01T10:00:00.000000+00:00"), threadRow("gm:b", "2026-11-30T10:00:00.000000+00:00")];

function chain(r: Read): any {
  const c: any = {};
  for (const m of ["select", "eq", "in", "ilike", "or", "not", "order", "limit", "maybeSingle", "is"]) c[m] = () => c;
  c.then = (ok: any, bad: any) =>
    Promise.resolve(
      r.kind === "from"
        ? r.name === "procurement_conversations"
          ? { data: [{ provider_id: VENDOR, providers: { id: VENDOR, name: "Ali" } }], error: null }
          : { data: [], error: null }
        : r.name === "list_mail_threads" || r.name === "list_mail_threads_other"
          ? { data: THREADS, error: null }
          : r.name === "mail_thread_hit_keys"
            ? hitAnswer
            : { data: [], error: null },
    ).then(ok, bad);
  return c;
}

const db = {
  supabase: {
    rpc: (name: string, payload: any) => {
      const r: Read = { kind: "rpc", name, payload };
      reads.push(r);
      return chain(r);
    },
    from: (name: string) => {
      const r: Read = { kind: "from", name };
      reads.push(r);
      return chain(r);
    },
  },
};

let app: INestApplication;
let base = "";
async function get(path: string, role = "owner", house = HOUSE) {
  const res = await fetch(`${base}/mail${path}`, { headers: { "x-test-house": house, "x-test-role": role } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const hitCall = () => reads.find((r) => r.name === "mail_thread_hit_keys");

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
        req.user = { userId: "d0000000-0000-4000-8000-0000000000aa", restaurantId: req.headers["x-test-house"], role: req.headers["x-test-role"] };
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
  reads = [];
  hitAnswer = { data: ["gm:b", "gm:old-page"], error: null };
});

describe("GET /mail/threads?q=", () => {
  it("marks each row and names every hit thread of the person, for the token's house, as an owner reads", async () => {
    const res = await get(`/threads?with=vendor:${VENDOR}&q=%20tahini%20`);
    expect(res.status).toBe(200);
    expect(res.body.threads.map((t: any) => [t.key, t.hit])).toEqual([["gm:a", false], ["gm:b", true]]);
    expect(res.body.hits).toEqual(["gm:b", "gm:old-page"]);
    expect(hitCall()?.payload).toEqual({
      p_restaurant_id: HOUSE,
      p_withhold_house_letters: false,
      p_provider_id: VENDOR,
      p_kind: null,
      p_address: null,
      p_query: "tahini",
    });
  });

  it("asks with the house's letters withheld for staff", async () => {
    await get(`/threads?with=vendor:${VENDOR}&q=tahini`, "staff");
    expect(hitCall()?.payload.p_withhold_house_letters).toBe(true);
  });

  it("reads a guest person's hits by kind and address, and never for staff", async () => {
    await get(`/threads?with=${encodeURIComponent("guest:g@kitchen.example")}&q=tahini`);
    expect(hitCall()?.payload).toMatchObject({ p_provider_id: null, p_kind: "guest", p_address: "g@kitchen.example" });
    reads = [];
    const staff = await get(`/threads?with=${encodeURIComponent("guest:g@kitchen.example")}&q=tahini`, "staff");
    expect(staff.body).toEqual({ person: null, threads: [], next: null });
    expect(hitCall()).toBeUndefined();
  });

  it("without q: no hit read, no hit field", async () => {
    const res = await get(`/threads?with=vendor:${VENDOR}`);
    expect(hitCall()).toBeUndefined();
    expect(res.body.hits).toBeUndefined();
    expect(res.body.threads.every((t: any) => !("hit" in t))).toBe(true);
  });

  it("a failed hit read is unknown (null), never 'no thread has the words', and the list still answers", async () => {
    hitAnswer = { data: null, error: { message: "boom" } };
    const res = await get(`/threads?with=vendor:${VENDOR}&q=tahini`);
    expect(res.status).toBe(200);
    expect(res.body.hits).toBeNull();
    expect(res.body.threads.every((t: any) => !("hit" in t))).toBe(true);
  });

  it("a search longer than the people search allows is refused as it is there", async () => {
    const res = await get(`/threads?with=vendor:${VENDOR}&q=${"x".repeat(500)}`);
    expect(res.status).toBe(400);
  });
});

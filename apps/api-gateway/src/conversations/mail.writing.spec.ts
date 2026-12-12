/**
 * "Mia is writing a reply" (r114 mail-gap g3) at the HTTP seam. The 45 s
 * window, the house predicate and "never yourself" are proven in SQL:
 * supabase/tests/20291211120200_mail_says_who_is_writing_a_reply_test.sql.
 * Here: who may beat, that the house and person are the token's, and who is named.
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
const ME = "d0000000-0000-4000-8000-0000000000aa";
const MIA = "d0000000-0000-4000-8000-0000000000b1";
const GONE = "d0000000-0000-4000-8000-0000000000b2";
const VENDOR = "vendor:11111111-1111-4111-8111-111111111111";
const WITH = `with=${encodeURIComponent(VENDOR)}`;
const SINCE = "2026-12-11T14:02:00.000000+00:00";

type Read = { kind: "rpc" | "from"; name: string; payload?: any };
let reads: Read[] = [];
let writersRows: unknown = [];
let writersError: { message: string } | null = null;

function chain(r: Read): any {
  const c: any = {};
  for (const m of ["select", "eq", "in", "or", "not", "order", "limit", "is"]) c[m] = () => c;
  c.then = (ok: any, bad: any) =>
    Promise.resolve(
      r.kind === "from"
        ? r.name === "user_restaurant_access"
          ? {
              data: [
                { user_id: MIA, role: "manager", is_active: true, valid_from: null, valid_until: null },
                { user_id: ME, role: "owner", is_active: true, valid_from: null, valid_until: null },
              ],
              error: null,
            }
          : r.name === "users"
            ? { data: [{ user_id: MIA, name: "Mia", email: "mia@x.example" }, { user_id: ME, name: "Me", email: "me@x.example" }], error: null }
            : { data: [], error: null }
        : r.name === "mail_thread_writers_now"
          ? { data: writersRows, error: writersError }
          : r.name === "mail_thread_writing_beat"
            ? { data: SINCE, error: null }
            : { data: true, error: null },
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
async function call(method: "GET" | "POST" | "DELETE", path: string, role: string, body?: unknown) {
  const res = await fetch(`${base}/mail${path}`, {
    method,
    headers: { "x-test-house": HOUSE_A, "x-test-role": role, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const rpc = (name: string) => reads.filter((r) => r.name === name);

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
        req.user = { userId: ME, restaurantId: req.headers["x-test-house"], role: req.headers["x-test-role"] };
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
  writersRows = [{ user_id: MIA, since: SINCE, at: SINCE }];
  writersError = null;
});

describe("POST/DELETE /mail/thread/writing", () => {
  it.each(["owner", "manager"])("%s beats in the token's house as the token's person", async (role) => {
    const res = await call("POST", "/thread/writing", role, { key: " gm:t1 ", with: VENDOR });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ key: "gm:t1", since: SINCE });
    expect(rpc("mail_thread_writing_beat")[0].payload).toEqual({ p_restaurant_id: HOUSE_A, p_thread_key: "gm:t1", p_person_key: VENDOR, p_user_id: ME });
  });

  it.each(["staff", "server"])("%s is refused before any write", async (role) => {
    expect((await call("POST", "/thread/writing", role, { key: "gm:t1", with: VENDOR })).status).toBe(403);
    expect((await call("DELETE", `/thread/writing?key=gm:t1&${WITH}`, role)).status).toBe(403);
    expect(reads).toEqual([]);
  });

  it("closing ends it for the token's person", async () => {
    const res = await call("DELETE", `/thread/writing?key=gm%3At1&${WITH}`, "owner");
    expect(res.status).toBe(200);
    expect(rpc("mail_thread_writing_stop")[0].payload).toEqual({ p_restaurant_id: HOUSE_A, p_thread_key: "gm:t1", p_person_key: VENDOR, p_user_id: ME });
  });

  it("no key, or one too long, is a 400", async () => {
    expect((await call("POST", "/thread/writing", "owner", { with: VENDOR })).status).toBe(400);
    expect((await call("POST", "/thread/writing", "owner", { key: "x".repeat(501), with: VENDOR })).status).toBe(400);
    expect(reads).toEqual([]);
  });
});

describe("GET /mail/thread/writing", () => {
  it("names the others writing now, for staff too, asking for the token's house without the reader", async () => {
    const res = await call("GET", `/thread/writing?key=gm:t1&${WITH}`, "staff");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ writers: [{ name: "Mia", since: SINCE }] });
    expect(rpc("mail_thread_writers_now")[0].payload).toEqual({ p_restaurant_id: HOUSE_A, p_thread_key: "gm:t1", p_person_key: VENDOR, p_user_id: ME });
  });

  it("never names the reader, nor someone who is no longer an owner or manager here", async () => {
    writersRows = [
      { user_id: ME, since: SINCE },
      { user_id: GONE, since: SINCE },
    ];
    const res = await call("GET", `/thread/writing?key=gm:t1&${WITH}`, "owner");
    expect(res.body).toEqual({ writers: [] });
  });

  it("a failed read is not known (null), never nobody", async () => {
    writersError = { message: "boom" };
    const res = await call("GET", `/thread/writing?key=gm:t1&${WITH}`, "owner");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ writers: null });
  });

  it("one key to two vendors is two threads: the person goes to SQL on every call", async () => {
    await call("POST", "/thread/writing", "owner", { key: "gm:t1", with: "vendor:22222222-2222-4222-8222-222222222222" });
    await call("GET", "/thread/writing?key=gm:t1&with=vendor:22222222-2222-4222-8222-222222222222", "owner");
    expect(rpc("mail_thread_writing_beat")[0].payload.p_person_key).toBe("vendor:22222222-2222-4222-8222-222222222222");
    expect(rpc("mail_thread_writers_now")[0].payload.p_person_key).toBe("vendor:22222222-2222-4222-8222-222222222222");
  });

  it("no person, or one that names nobody, is a 400 before any read or write", async () => {
    expect((await call("POST", "/thread/writing", "owner", { key: "gm:t1" })).status).toBe(400);
    expect((await call("POST", "/thread/writing", "owner", { key: "gm:t1", with: "nobody" })).status).toBe(400);
    expect((await call("DELETE", "/thread/writing?key=gm:t1", "owner")).status).toBe(400);
    expect((await call("GET", "/thread/writing?key=gm:t1", "staff")).status).toBe(400);
    expect(reads).toEqual([]);
  });

  it("staff learn nothing on a team or guest person's thread; an owner does", async () => {
    const guest = "with=guest%3Adana%40x.example";
    const staff = await call("GET", `/thread/writing?key=gm:t1&${guest}`, "staff");
    expect(staff.body).toEqual({ writers: [] });
    expect(rpc("mail_thread_writers_now")).toEqual([]);
    const owner = await call("GET", `/thread/writing?key=gm:t1&${guest}`, "owner");
    expect(owner.body).toEqual({ writers: [{ name: "Mia", since: SINCE }] });
    expect(rpc("mail_thread_writers_now")[0].payload.p_person_key).toBe("guest:dana@x.example");
  });
});

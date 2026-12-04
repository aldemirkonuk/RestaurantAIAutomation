import { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { RateLimitGuard } from "./rate-limit.guard";
import { IS_PUBLIC_KEY } from "../../auth/decorators/public.decorator";

/**
 * AC-02 / AC-03 and the red team's "missed" note: the global limiter ran
 * before JwtAuthGuard, so `request.user` was never set, the per-user branch
 * was dead, and every mudavym.com visitor shared Vercel's egress address.
 */
const SECRET = "test-secret-for-the-rate-limit-spec";
const config = { get: (k: string) => (k === "JWT_SECRET" ? SECRET : undefined) };
const jwt = new JwtService({});

function token(sub: string, secret = SECRET): string {
  return jwt.sign({ sub, email: "x@y.test" }, { secret, expiresIn: "5m" });
}

function ctx(opts: {
  headers?: Record<string, string>;
  path?: string;
  isPublic?: boolean;
}) {
  const headers: Record<string, string | number> = {};
  const handler = function h() {};
  if (opts.isPublic) Reflect.defineMetadata(IS_PUBLIC_KEY, true, handler);
  class C {}
  const request = {
    headers: opts.headers ?? {},
    route: { path: opts.path ?? "/api/v1/thing" },
    url: opts.path ?? "/api/v1/thing",
    socket: { remoteAddress: "10.0.0.1" },
  };
  const context = {
    getHandler: () => handler,
    getClass: () => C,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({
        setHeader: (k: string, v: string | number) => {
          headers[k] = v;
        },
      }),
    }),
  } as unknown as ExecutionContext;
  return { context, headers };
}

function guard() {
  return new RateLimitGuard(new Reflector(), config as any);
}

async function remaining(g: RateLimitGuard, c: ReturnType<typeof ctx>) {
  await g.canActivate(c.context);
  return c.headers["X-RateLimit-Remaining"];
}

describe("RateLimitGuard client key", () => {
  afterEach(() => jest.restoreAllMocks());

  it("gives two signed-in people behind one shared egress address separate budgets", async () => {
    const g = guard();
    const shared = { "x-forwarded-for": "198.51.100.7" };
    const a1 = await remaining(
      g,
      ctx({ headers: { ...shared, authorization: `Bearer ${token("user-a")}` } }),
    );
    const a2 = await remaining(
      g,
      ctx({ headers: { ...shared, authorization: `Bearer ${token("user-a")}` } }),
    );
    const b1 = await remaining(
      g,
      ctx({ headers: { ...shared, authorization: `Bearer ${token("user-b")}` } }),
    );
    expect(a1).toBe(99);
    expect(a2).toBe(98);
    expect(b1).toBe(99);
  });

  it("does not trust a bearer token it cannot verify: a forged one lands in the IP bucket", async () => {
    const g = guard();
    const shared = { "x-forwarded-for": "198.51.100.7" };
    await remaining(g, ctx({ headers: shared }));
    const forged = await remaining(
      g,
      ctx({
        headers: {
          ...shared,
          authorization: `Bearer ${token("victim", "some-other-secret")}`,
        },
      }),
    );
    expect(forged).toBe(98);
  });

  it("keys a @Public route on the address even when a valid token is attached, so one attacker with many accounts cannot mint login budgets", async () => {
    const g = guard();
    const shared = { "x-forwarded-for": "198.51.100.7" };
    const first = await remaining(
      g,
      ctx({
        headers: { ...shared, authorization: `Bearer ${token("u1")}` },
        isPublic: true,
        path: "/api/v1/auth/login",
      }),
    );
    const second = await remaining(
      g,
      ctx({
        headers: { ...shared, authorization: `Bearer ${token("u2")}` },
        isPublic: true,
        path: "/api/v1/auth/login",
      }),
    );
    expect(first).toBe(9);
    expect(second).toBe(8);
  });

  it("does not let a caller pick its own bucket by spoofing the leftmost x-forwarded-for entry", async () => {
    const g = guard();
    const one = await remaining(
      g,
      ctx({ headers: { "x-forwarded-for": "203.0.113.1, 198.51.100.7" } }),
    );
    const two = await remaining(
      g,
      ctx({ headers: { "x-forwarded-for": "203.0.113.2, 198.51.100.7" } }),
    );
    expect(one).toBe(99);
    expect(two).toBe(98);
  });
});

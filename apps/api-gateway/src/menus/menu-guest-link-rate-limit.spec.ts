import { HttpException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { RATE_LIMIT_KEY, RateLimitGuard } from "../common/rate-limit/rate-limit.guard";
import { PEER_LIMIT_FACTOR } from "../common/rate-limit/client-address";
import { MenuGuestLinkController, PublicMenuController } from "./menu-guest-link.controller";

/**
 * The guest menu's 60-a-minute cap holds against a forged X-Forwarded-For
 * (r111 menu review F6; r112 menu-r112-5).
 *
 * The guard key itself is #855/#906's change (client-address.ts): the address
 * Railway's edge wrote is the right-most entry ("peer"), the one left of it is
 * "client". These cases run the REAL global guard against the REAL handlers,
 * so each route's own @RateLimit (or the path default) is what is read:
 *   - GET /public/menus/:token: public, @RateLimit 60/60 s, prefix public-menu;
 *   - GET /menus/guest-link: owner-only, no @RateLimit, so the path default
 *     (100/60 s). The global guard runs before JwtAuthGuard, so request.user
 *     is absent there too and the key is the address on both routes.
 *
 * Railway documents that its edge REPLACES the header (one entry); a
 * moderator answer (2026-09-29) says the same. Neither was measured here
 * (production is not queried), so the appending shape is covered as well.
 *
 * PRE-FIX PROOF: with getClientIp back on the left-most entry, the
 * "fresh left-most entry" cases pass 6000 / 10000 calls instead of 60 / 100;
 * with the peer bucket removed, the "two-entry" cases never see a 429.
 */

const EDGE_SAW = "198.51.100.7"; // the caller's real address, written by Railway's edge
const FORGED = "192.0.2.66"; // a fixed address the caller wrote just left of the edge's
const fresh = (i: number) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

function newGuard() {
  const guard = new RateLimitGuard(new Reflector(), {} as any);
  clearInterval((guard as any).cleanupInterval);
  return guard;
}

// What Nest's ExecutionContext hands the guard: the route method and its controller class.
type Route = {
  handler: (...args: any[]) => unknown;
  cls: new (...args: any[]) => unknown;
  url: string;
  path: string;
};

const GUEST_READ: Route = {
  handler: PublicMenuController.prototype.read,
  cls: PublicMenuController,
  url: "/api/v1/public/menus/abc123",
  path: "/api/v1/public/menus/:token",
};
const OWNER_READ: Route = {
  handler: MenuGuestLinkController.prototype.get,
  cls: MenuGuestLinkController,
  url: "/api/v1/menus/guest-link",
  path: "/api/v1/menus/guest-link",
};

function context(route: Route, xff: string) {
  const res = { setHeader: jest.fn() };
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { "x-forwarded-for": xff },
        url: route.url,
        route: { path: route.path },
        socket: { remoteAddress: "100.64.0.2" },
      }),
      getResponse: () => res,
    }),
    getHandler: () => route.handler,
    getClass: () => route.cls,
  } as any;
}

/** How many calls pass before the first 429 (stops at `cap`). */
async function passesBeforeRefusal(route: Route, xff: (i: number) => string, cap: number) {
  const guard = newGuard();
  for (let i = 0; i < cap; i++) {
    try {
      await guard.canActivate(context(route, xff(i)));
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(429);
      return i;
    }
  }
  return cap;
}

describe.each([
  ["GET /public/menus/:token (public)", GUEST_READ, 60],
  ["GET /menus/guest-link (owner, path default)", OWNER_READ, 100],
])("RateLimitGuard on %s", (_name, route, limit) => {
  it("edge REPLACES the header: one address, cut off at the route's limit", async () => {
    expect(await passesBeforeRefusal(route, () => EDGE_SAW, limit + 5)).toBe(limit);
  });

  it("edge APPENDS, the caller rotates a fresh left-most entry: one bucket, the route's limit", async () => {
    const n = await passesBeforeRefusal(
      route,
      (i) => `${fresh(i)}, ${FORGED}, ${EDGE_SAW}`,
      limit * PEER_LIMIT_FACTOR + 5,
    );
    expect(n).toBe(limit);
  });

  it("edge APPENDS, the caller rotates the only entry left of the edge's: the edge-seen bucket still holds", async () => {
    const n = await passesBeforeRefusal(
      route,
      (i) => `${fresh(i)}, ${EDGE_SAW}`,
      limit * PEER_LIMIT_FACTOR + 5,
    );
    expect(n).toBe(limit * PEER_LIMIT_FACTOR);
  });

  it("two callers the edge saw apart keep apart buckets", async () => {
    const guard = newGuard();
    for (let i = 0; i < limit; i++) await guard.canActivate(context(route, EDGE_SAW));
    await expect(guard.canActivate(context(route, EDGE_SAW))).rejects.toThrow(HttpException);
    await expect(guard.canActivate(context(route, "198.51.100.8"))).resolves.toBe(true);
  });
});

it("the guest read keeps its own 60-a-minute cap and prefix (not the path default)", () => {
  const config = new Reflector().get(RATE_LIMIT_KEY, PublicMenuController.prototype.read);
  expect(config).toEqual({ limit: 60, windowSeconds: 60, keyPrefix: "public-menu" });
});

import { HttpException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { RATE_LIMIT_KEY, RateLimitGuard } from "../common/rate-limit/rate-limit.guard";
import { AuthController } from "./auth.controller";

/**
 * POST /auth/register/restaurant checks the account's password (validateUser,
 * the same check as sign-in), so it carries sign-in's limit: the /auth/
 * address bucket AND a bucket per account, so one account's password cannot be
 * tried from as many addresses as a caller has (merge train B2 gate).
 *
 * These run the REAL global guard against the REAL handler, so the route's own
 * @RateLimit is what is read. Every call comes from a NEW address, so the
 * address and edge-seen buckets never fill: only the account bucket can stop it.
 *
 * PRE-FIX PROOF: with the route's @RateLimit removed, the same-account case
 * passes all 25 calls (no account bucket exists) instead of 10.
 */

const fresh = (i: number) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

function newGuard() {
  const guard = new RateLimitGuard(new Reflector(), {} as any);
  clearInterval((guard as any).cleanupInterval);
  return guard;
}

function context(address: string, email: unknown) {
  const res = { setHeader: jest.fn() };
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { "x-forwarded-for": address },
        url: "/api/v1/auth/register/restaurant",
        route: { path: "/api/v1/auth/register/restaurant" },
        socket: { remoteAddress: address },
        body: { email, password: "wrong-guess", restaurantName: "House" },
      }),
      getResponse: () => res,
    }),
    getHandler: () => AuthController.prototype.registerRestaurant,
    getClass: () => AuthController,
  } as any;
}

/** How many calls pass before the first 429 (stops at `cap`). */
async function passesBeforeRefusal(email: (i: number) => unknown, cap: number) {
  const guard = newGuard();
  for (let i = 0; i < cap; i++) {
    try {
      await guard.canActivate(context(fresh(i + 1), email(i)));
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(429);
      return i;
    }
  }
  return cap;
}

describe("POST /auth/register/restaurant rate limit", () => {
  it("carries sign-in's @RateLimit shape, account field included", () => {
    const login = Reflect.getMetadata(RATE_LIMIT_KEY, AuthController.prototype.login);
    const house = Reflect.getMetadata(RATE_LIMIT_KEY, AuthController.prototype.registerRestaurant);
    expect(house).toEqual({ limit: 10, windowSeconds: 60, accountField: "email" });
    expect(house).toEqual(login);
  });

  it("POST /auth/join carries the same per-account shape (a wrong password refunds the invite)", () => {
    const login = Reflect.getMetadata(RATE_LIMIT_KEY, AuthController.prototype.login);
    const join = Reflect.getMetadata(RATE_LIMIT_KEY, AuthController.prototype.joinViaInvite);
    expect(join).toEqual({ limit: 10, windowSeconds: 60, accountField: "email" });
    expect(join).toEqual(login);
  });

  it("one account tried from a new address each time is cut off at 10", async () => {
    expect(await passesBeforeRefusal(() => "owner@example.com", 25)).toBe(10);
  });

  it("the account is folded as sign-in folds it: case and spaces do not make a new bucket", async () => {
    const spellings = ["owner@example.com", " Owner@Example.com", "OWNER@EXAMPLE.COM "];
    expect(await passesBeforeRefusal((i) => spellings[i % 3], 25)).toBe(10);
  });

  it("different accounts from different addresses are not held by one another", async () => {
    expect(await passesBeforeRefusal((i) => `owner${i}@example.com`, 25)).toBe(25);
  });
});

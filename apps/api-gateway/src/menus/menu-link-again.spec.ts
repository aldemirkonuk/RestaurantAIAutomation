import "reflect-metadata";
import { ForbiddenException, RequestMethod } from "@nestjs/common";
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { MenuVersionsController } from "./menus.controller";
import { sourceHostOf } from "./menus.service";
import { RATE_LIMIT_KEY } from "../common/rate-limit/rate-limit.guard";
import { AUTHED_RATE_LIMIT_KEY, AuthedRateLimitGuard } from "../common/rate-limit/authed-rate-limit.guard";
import { OrganizationsService } from "../organizations/organizations.service";

/**
 * r114 menu-g1, "Check the page again": POST /menu-versions/:menuId/read-link-again.
 * Owner or manager, the session's house, 6 in 10 minutes both by address and by
 * house. The service half (same page reopens, changed page drafts, 404/409) is
 * in menus.service.spec.ts beside the other link reads, on the shared fake.
 */

function orgs(role: string | null) {
  const organizations = new OrganizationsService({} as never);
  jest.spyOn(organizations, "resolveRestaurantRole").mockResolvedValue(role);
  return organizations;
}
const MENU = "11111111-1111-4111-8111-111111111111";
const REPLY = {
  menuId: MENU,
  current: true,
  reopened: { readAt: "2026-12-01T10:00:00Z" },
  itemsExtracted: 1,
  submissionsCreated: 0,
  items: [{ menuItemId: "l-1", name: "Opus One", rawText: "Opus One 62 cost 30 Supplier X" }],
  source: { kept: true, failure: null },
  warnings: [],
};

describe("POST /menu-versions/:menuId/read-link-again -- the route", () => {
  const handler = MenuVersionsController.prototype.readLinkAgain;

  it("is a POST on the menu-versions controller", () => {
    expect(Reflect.getMetadata(PATH_METADATA, MenuVersionsController)).toBe("menu-versions");
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(":menuId/read-link-again");
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
  });

  it("is bounded 6 per 600 s by address (menu-link-again) and by house", () => {
    expect(Reflect.getMetadata(RATE_LIMIT_KEY, handler)).toEqual({ limit: 6, windowSeconds: 600, keyPrefix: "menu-link-again" });
    expect(Reflect.getMetadata(AUTHED_RATE_LIMIT_KEY, handler)).toEqual([
      expect.objectContaining({ limit: 6, windowSeconds: 600, scope: "restaurant", bucket: "menu-link-again" }),
    ]);
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(AuthedRateLimitGuard);
  });
});

describe("POST /menu-versions/:menuId/read-link-again -- who may ask", () => {
  function controller(role: string | null) {
    const readLinkAgain = jest.fn(async () => REPLY);
    const c = new MenuVersionsController({ readLinkAgain } as any, orgs(role));
    return { c, readLinkAgain };
  }

  it.each(["owner", "manager"])("a %s checks the page for the session's house", async (role) => {
    const { c, readLinkAgain } = controller(role);
    await expect(c.readLinkAgain("rest-1", "u-1", role, MENU)).resolves.toMatchObject({ menuId: MENU, reopened: expect.any(Object) });
    expect(readLinkAgain).toHaveBeenCalledWith("rest-1", "u-1", MENU);
  });

  it.each(["staff", null])("%s is refused 403 in words, before anything is fetched", async (role) => {
    const { c, readLinkAgain } = controller(role as string | null);
    const p = c.readLinkAgain("rest-1", "u-1", role as string | null, MENU);
    await expect(p).rejects.toBeInstanceOf(ForbiddenException);
    await expect(p).rejects.toThrow(/read a menu's page again/);
    expect(readLinkAgain).not.toHaveBeenCalled();
  });

  it("a session with no house is refused, nothing fetched", async () => {
    const { c, readLinkAgain } = controller("owner");
    await expect(c.readLinkAgain(undefined as any, "u-1", "owner", MENU)).rejects.toThrow(/not attached to a restaurant/);
    expect(readLinkAgain).not.toHaveBeenCalled();
  });

  it("the reply goes through the raw-line rule: a manager sees the raw line, a role that does not see money would not", async () => {
    const { c } = controller("manager");
    expect(JSON.stringify(await c.readLinkAgain("rest-1", "u-1", "manager", MENU))).toContain("Supplier X");
    const { c: asMember } = controller("manager");
    expect(JSON.stringify(await asMember.readLinkAgain("rest-1", "u-1", "staff", MENU))).not.toContain("Supplier X");
  });
});

describe("sourceHostOf -- only the host reaches the web", () => {
  it.each([
    ["https://www.menu.example/wines?x=1#y", "www.menu.example"],
    ["https://menu.example", "menu.example"],
    [null, null],
    ["", null],
    ["not a link", null],
    [42, null],
  ])("%p -> %p", (url, host) => {
    expect(sourceHostOf(url)).toBe(host);
  });
});

import { NotFoundException } from "@nestjs/common";
import { MenusService } from "./menus.service";
import { OnboardingController } from "./menus.controller";
import { DatabaseService } from "../database/database.service";

/**
 * GET /onboarding/progress for a member with no checklist row (an invitee,
 * or an account that predates the row) answered 404 on every page load (r17
 * walk). No row is a state: the read answers null (200, no body). The PATCH
 * path still needs the row and still says so.
 */
type Row = Record<string, any>;

function fakeSupabase(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let patch: Row | null = null;
      const rows = () =>
        (tables[table] ?? []).filter((r) =>
          filters.every(([c, v]) => r[c] === v),
        );
      const api: any = {
        select: () => api,
        update: (p: Row) => ((patch = p), api),
        eq: (c: string, v: unknown) => (filters.push([c, v]), api),
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () => {
          const r = rows()[0];
          if (r && patch) Object.assign(r, patch);
          return { data: r ?? null, error: r ? null : { message: "no row" } };
        },
        then: (ok: (v: unknown) => unknown) => {
          if (patch) rows().forEach((r) => Object.assign(r, patch));
          return Promise.resolve({ data: rows(), error: null }).then(ok);
        },
      };
      return api;
    },
  };
}

function build(tables: Record<string, Row[]>) {
  const db = { supabase: fakeSupabase(tables) } as unknown as DatabaseService;
  const service = new MenusService(
    db,
    undefined as any,
    undefined as any,
    undefined as any,
  );
  const controller = new OnboardingController(service, undefined as any);
  return { service, controller };
}

describe("GET /onboarding/progress", () => {
  it("answers null, not a 404, for a member with no checklist row", async () => {
    const { controller } = build({ user_onboarding_progress: [] });
    await expect(
      controller.getProgress({ userId: "u-invitee" }),
    ).resolves.toBeNull();
  });

  it("still answers the row, with activation, for the account that opened the house", async () => {
    const { controller } = build({
      user_onboarding_progress: [
        {
          id: "p1",
          user_id: "u-owner",
          restaurant_id: "r1",
          menu_uploaded: true,
        },
      ],
      restaurants: [{ id: "r1", threshold_configured: true }],
      restaurant_menus: [],
    });
    const progress = await controller.getProgress({ userId: "u-owner" });
    expect(progress).toMatchObject({
      user_id: "u-owner",
      menu_uploaded: true,
      activated: true,
    });
  });
});

describe("PATCH /onboarding/progress", () => {
  it("still refuses with a 404 when there is no row to update", async () => {
    const { controller } = build({ user_onboarding_progress: [] });
    await expect(
      controller.updateProgress({ vendor_added: true } as any, {
        userId: "u-invitee",
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

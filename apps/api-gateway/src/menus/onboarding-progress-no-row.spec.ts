import { NotFoundException } from "@nestjs/common";
import { MenusService } from "./menus.service";
import { OnboardingController } from "./menus.controller";

// r111-6: /house asked GET /onboarding/progress and drew a red 404 on every
// visit by a user with no progress row. No row is "no progress yet": GET
// answers JSON null with a 200, and only the PATCH path still says NotFound.

function serviceWith(row: Record<string, unknown> | null) {
  const query: any = {
    select: () => query,
    eq: () => query,
    update: () => query,
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const dbService = { supabase: { from: () => query } } as any;
  return new MenusService(dbService, undefined as any, undefined as any, undefined as any);
}

function response() {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

describe("GET /onboarding/progress for a user with no progress row", () => {
  it("answers JSON null with a 200, not a 404", async () => {
    const controller = new OnboardingController(serviceWith(null), undefined as any);
    const res = response();
    await controller.getProgress({ userId: "u-1" }, res);
    expect(res.json).toHaveBeenCalledWith(null);
    expect(res.status).not.toHaveBeenCalled();
  });

  it("a user with a row still gets the row", async () => {
    const row = { id: "p-1", restaurant_id: "r-1", menu_uploaded: true, vendor_added: true };
    const controller = new OnboardingController(serviceWith(row), undefined as any);
    const res = response();
    await controller.getProgress({ userId: "u-1" }, res);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p-1", vendor_added: true, menu_uploaded: true }),
    );
  });

  it("the read is null, and the PATCH path's read still refuses with NotFound", async () => {
    const service = serviceWith(null);
    await expect(service.readOnboardingProgress("u-1")).resolves.toBeNull();
    await expect(service.getOnboardingProgress("u-1")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a failed read is thrown, never answered as no row", async () => {
    const query: any = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: null, error: new Error("db down") }),
    };
    const service = new MenusService({ supabase: { from: () => query } } as any, undefined as any, undefined as any, undefined as any);
    const controller = new OnboardingController(service, undefined as any);
    const res = response();
    await expect(controller.getProgress({ userId: "u-1" }, res)).rejects.toThrow("db down");
    expect(res.json).not.toHaveBeenCalled();
  });
});

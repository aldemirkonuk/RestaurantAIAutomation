import { ConflictException } from "@nestjs/common";
import { MenusService } from "./menus.service";

/**
 * r114 menu: a draft whose missed pages are being read again cannot be made
 * current. The re-read inserts pending lines and then checks the draft is still
 * a draft; made current in that window, it would carry unreviewed lines and then
 * lose them, leaving inventory seeds and price moves with no menu line.
 */
function build(version: Record<string, unknown>) {
  const rpc = jest.fn(async () => ({ data: { outcome: "made_current", previous_menu_ids: [], made_current_at: "2026-12-11T10:00:00Z" }, error: null }));
  const db = { supabase: { rpc }, getRestaurantMemberIdsOrThrow: jest.fn(async () => []) };
  const service = new MenusService(db as any, undefined as any, undefined as any, undefined as any, { persistForRestaurant: jest.fn(async () => ({ inserted: 0, ids: [] })) } as any);
  const s = service as any;
  jest.spyOn(s, "readLines").mockResolvedValue([{ id: "n1", name: "Adana", category: "main", kitchen_line: true, bottle_price: 24 }]);
  jest.spyOn(s, "readVersionRow").mockResolvedValue(version);
  jest.spyOn(s, "computePlan").mockResolvedValue({ fingerprint: "fp", lines: [] });
  jest.spyOn(s, "markMenuUploaded").mockResolvedValue(undefined);
  jest.spyOn(s, "addToInventory").mockResolvedValue({ priceSync: new Map() });
  jest.spyOn(s, "getDefaultThresholdMin").mockResolvedValue(3);
  return { service, rpc };
}

describe("make-current while the missed pages are read again", () => {
  it("is refused with a 409 in words, and nothing is switched", async () => {
    const { service, rpc } = build({ status: "draft", read_state: "done", reread_started_at: new Date(Date.now() - 60_000).toISOString() });
    const err = await service.makeCurrent("rest-1", "menu-new", "u-owner", "fp").catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toMatch(/missed pages are being read again/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("goes ahead when no re-read runs, or the last one has been silent for over half an hour", async () => {
    for (const reread_started_at of [null, new Date(Date.now() - 31 * 60_000).toISOString()]) {
      const { service, rpc } = build({ status: "draft", read_state: "done", reread_started_at });
      await service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
      expect(rpc).toHaveBeenCalledTimes(1);
    }
  });
});

import { MenusService } from "./menus.service";

/**
 * r111 menu-g5: the floor is told when the menu changes. One bell for every
 * active member of the JWT house, written by the call that won the status flip
 * and by no other, whose words are counts from the plan's own `menuDiff`.
 */

type Row = Record<string, unknown>;
const OLD: Row[] = [
  { id: "o1", name: "Mercimek", category: "soup", kitchen_line: true, bottle_price: 8 },
  { id: "o2", name: "Adana", category: "main", kitchen_line: true, bottle_price: 20 },
  { id: "o3", name: "Pasta", category: "main", kitchen_line: true, bottle_price: 14 },
  { id: "o4", name: "Opus One", producer: "Opus", vintage: 2019, category: "red", kitchen_line: false, bottle_price: 300 },
];
const NEW: Row[] = [
  { id: "n1", name: "Mercimek", category: "soup", kitchen_line: true, bottle_price: 8 },
  { id: "n2", name: "Adana", category: "main", kitchen_line: true, bottle_price: 24 },
  { id: "n3", name: "Baklava", category: "dessert", kitchen_line: true, bottle_price: 9 },
  { id: "n4", name: "Kunefe", category: "dessert", kitchen_line: true, bottle_price: 10 },
  { id: "n5", name: "Opus One", producer: "Opus", vintage: 2019, category: "red", kitchen_line: false, bottle_price: 320 },
  { id: "n6", name: "Opus One", producer: "Opus", vintage: 2020, category: "red", kitchen_line: false, bottle_price: 340 },
];

function build(opts: {
  outcome?: "made_current" | "already_current";
  previous?: string[];
  members?: Record<string, string[]>;
  persist?: jest.Mock;
  oldRead?: () => Promise<Row[]>;
}) {
  const persist = opts.persist ?? jest.fn(async () => ({ inserted: 3, ids: ["a", "b", "c"] }));
  const members = opts.members ?? { "rest-1": ["u-owner", "u-waiter", "u-cook"], "rest-2": ["u-other"] };
  const db = {
    supabase: {
      rpc: async () => ({
        data: {
          outcome: opts.outcome ?? "made_current",
          previous_menu_ids: opts.previous ?? ["menu-old"],
          made_current_at: "2026-11-28T10:00:00Z",
        },
        error: null,
      }),
    },
    getRestaurantMemberIdsOrThrow: jest.fn(async (house: string) => members[house] ?? []),
  };
  const service = new MenusService(db as any, undefined as any, undefined as any, undefined as any, {
    persistForRestaurant: persist,
  } as any);
  const s = service as any;
  jest.spyOn(s, "readLines").mockImplementation(async (id: string) =>
    id === "menu-old" ? (opts.oldRead ? opts.oldRead() : OLD) : NEW,
  );
  jest.spyOn(s, "readVersionRow").mockResolvedValue({ status: "draft", read_state: "done" });
  jest.spyOn(s, "computePlan").mockResolvedValue({ fingerprint: "fp", lines: [] });
  jest.spyOn(s, "markMenuUploaded").mockResolvedValue(undefined);
  jest.spyOn(s, "addToInventory").mockResolvedValue({ priceSync: new Map() });
  return { service, persist, db };
}

describe("a menu becoming current tells the house (menu-g5)", () => {
  it("writes one bell for the house's members, the title, the counts over every line kind, and the link", async () => {
    const { service, persist } = build({});
    const r = await service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
    expect(r.outcome).toBe("made_current");
    expect(persist).toHaveBeenCalledTimes(1);
    const [house, payload, opts] = persist.mock.calls[0];
    expect(house).toBe("rest-1");
    expect(payload).toMatchObject({
      type: "menu_changed",
      title: "The menu changed",
      // 2 new dishes and a new vintage of a drink; Adana and Opus 2019 changed price; Pasta gone.
      message: "3 new, 2 prices changed, 1 taken off",
      actionUrl: "/menu",
      groupKey: "menu_changed:menu-new",
      metadata: { menuId: "menu-new" },
    });
    // Every member of the house, staff included, and nobody else.
    expect(opts.onlyUserIds).toEqual(["u-owner", "u-waiter", "u-cook"]);
    expect(opts.dedupeWithinMinutes).toBeGreaterThan(0);
  });

  it("never reaches another house's members: the people are the caller's house, read by its id", async () => {
    const { service, persist, db } = build({});
    await service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
    expect(db.getRestaurantMemberIdsOrThrow).toHaveBeenCalledWith("rest-1");
    expect(db.getRestaurantMemberIdsOrThrow).not.toHaveBeenCalledWith("rest-2");
    expect(persist.mock.calls[0][2].onlyUserIds).not.toContain("u-other");
  });

  it("a second choice of the same version writes nothing", async () => {
    const { service, persist } = build({ outcome: "already_current" });
    await service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
    expect(persist).not.toHaveBeenCalled();
  });

  it("a house's first menu has nothing to change from and tells no one", async () => {
    const { service, persist } = build({ previous: [] });
    await service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
    expect(persist).not.toHaveBeenCalled();
  });

  it("a bell that fails leaves the make-current answer unchanged", async () => {
    const ok = build({});
    const good = await ok.service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
    const rejecting = build({ persist: jest.fn(async () => { throw new Error("socket down"); }) });
    const same = await rejecting.service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
    expect(same).toEqual(good);
    const noRoster = build({});
    noRoster.db.getRestaurantMemberIdsOrThrow.mockRejectedValue(new Error("roster unreadable"));
    expect(await noRoster.service.makeCurrent("rest-1", "menu-new", "u-owner", "fp")).toEqual(good);
    expect(noRoster.persist).not.toHaveBeenCalled();
  });

  it("an unreadable old menu is said in words, never counts from nothing", async () => {
    const { service, persist } = build({ oldRead: async () => { throw new Error("read failed"); } });
    await service.makeCurrent("rest-1", "menu-new", "u-owner", "fp");
    expect(persist.mock.calls[0][1].message).toBe("What changed could not be read. Open the menu to see it.");
  });
});

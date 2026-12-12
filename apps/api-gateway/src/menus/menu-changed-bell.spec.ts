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
  madeCurrentAt?: string;
}) {
  const persist = opts.persist ?? jest.fn(async () => ({ inserted: 3, ids: ["a", "b", "c"] }));
  const members = opts.members ?? { "rest-1": ["u-owner", "u-waiter", "u-cook"], "rest-2": ["u-other"] };
  const db = {
    supabase: {
      rpc: async () => ({
        data: {
          outcome: opts.outcome ?? "made_current",
          previous_menu_ids: opts.previous ?? ["menu-old"],
          made_current_at: opts.madeCurrentAt ?? "2026-11-28T10:00:00Z",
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
  jest.spyOn(s, "assertNotBeingReread").mockResolvedValue(undefined); // this suite's client has no tables
  jest.spyOn(s, "computePlan").mockResolvedValue({ fingerprint: "fp", lines: [] });
  jest.spyOn(s, "markMenuUploaded").mockResolvedValue(undefined);
  jest.spyOn(s, "addToInventory").mockResolvedValue({ priceSync: new Map() });
  // The house par is read before the switch (r102 review, carried in by #2900); this suite's client has no tables.
  jest.spyOn(s as any, "getDefaultThresholdMin").mockResolvedValue(3);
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
      groupKey: "menu_changed:menu-new:2026-11-28T10:00:00Z",
      metadata: { menuId: "menu-new" },
    });
    // Every member of the house, staff included, and nobody else.
    expect(opts.onlyUserIds).toEqual(["u-owner", "u-waiter", "u-cook"]);
    expect(opts.dedupeWithinMinutes).toBeGreaterThan(0);
  });

  it("an archived menu chosen again is a new switch: A, B, A tells the house twice for A", async () => {
    const first = build({ madeCurrentAt: "2026-11-28T10:00:00Z" });
    await first.service.makeCurrent("rest-1", "menu-a", "u-owner", "fp");
    const again = build({ madeCurrentAt: "2026-12-02T09:30:00Z" });
    await again.service.makeCurrent("rest-1", "menu-a", "u-owner", "fp");
    const k1 = first.persist.mock.calls[0][1].groupKey;
    const k2 = again.persist.mock.calls[0][1].groupKey;
    expect(k1).toBe("menu_changed:menu-a:2026-11-28T10:00:00Z");
    expect(k2).toBe("menu_changed:menu-a:2026-12-02T09:30:00Z");
    expect(k1).not.toBe(k2);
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

describe("what the current menu changed (menu-g5, GET /menu-versions/:id/changes)", () => {
  function changesService(opts: { row?: Row; previous?: string[]; queryError?: boolean; oldRead?: () => Promise<Row[]> }) {
    const eqs: Array<[string, unknown]> = [];
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => {
        eqs.push([c, v]);
        return q;
      },
      then: (res: (v: unknown) => unknown) =>
        res(
          opts.queryError
            ? { data: null, error: { message: "db down" } }
            : { data: (opts.previous ?? ["menu-old"]).map((id) => ({ id })), error: null },
        ),
    };
    const db = { supabase: { from: () => q } };
    const service = new MenusService(db as any, undefined as any, undefined as any, undefined as any, undefined as any);
    const s = service as any;
    jest.spyOn(s, "readVersionRow").mockResolvedValue(opts.row ?? { status: "active", made_current_at: "2026-11-28T10:00:00Z" });
    jest.spyOn(s, "readLines").mockImplementation(async (id: string) =>
      id === "menu-old" ? (opts.oldRead ? opts.oldRead() : OLD) : NEW,
    );
    return { service, eqs };
  }

  it("lists the new, the changed and the gone against the menus its choice retired, in the caller's house", async () => {
    const { service, eqs } = changesService({});
    const r = await service.changesFor("rest-1", "menu-new");
    expect(r.since).toBe("2026-11-28T10:00:00Z");
    expect(r.diff?.added.map((a) => a.name).sort()).toEqual(["Baklava", "Kunefe", "Opus One"]);
    expect(r.diff?.gone.map((g) => g.name)).toEqual(["Pasta"]);
    expect(r.diff?.changed.map((c) => c.name).sort()).toEqual(["Adana", "Opus One"]);
    expect(eqs).toContainEqual(["restaurant_id", "rest-1"]);
    expect(eqs).toContainEqual(["retired_at", "2026-11-28T10:00:00Z"]);
  });

  it("a menu that is not the current one has no diff, even one that was current once", async () => {
    const draft = changesService({ row: { status: "draft", made_current_at: null } });
    expect(await draft.service.changesFor("rest-1", "menu-new")).toEqual({ since: null, diff: null });
    const old = changesService({ row: { status: "archived", made_current_at: "2026-10-01T10:00:00Z" } });
    expect(await old.service.changesFor("rest-1", "menu-new")).toEqual({ since: "2026-10-01T10:00:00Z", diff: null });
  });

  it("a house's first menu replaced none and has no diff", async () => {
    const { service } = changesService({ previous: [] });
    expect((await service.changesFor("rest-1", "menu-new")).diff).toBeNull();
  });

  it("a failed read throws: never an empty list", async () => {
    await expect(changesService({ queryError: true }).service.changesFor("rest-1", "menu-new")).rejects.toThrow(/could not be read/);
    await expect(
      changesService({ oldRead: async () => { throw new Error("read failed"); } }).service.changesFor("rest-1", "menu-new"),
    ).rejects.toThrow("read failed");
  });
});

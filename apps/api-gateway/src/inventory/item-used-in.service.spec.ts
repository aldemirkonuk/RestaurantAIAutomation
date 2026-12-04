import { FakeDb } from "../notifications/producers/testing/fake-db";
import { ItemUsedInService } from "./item-used-in.service";

const H = "house-1";
const I = "item-1";

function seed(item: Record<string, any>) {
  const db = new FakeDb();
  db.tables.restaurant_inventory = [{ id: I, restaurant_id: H, wine_name: null, ...item }];
  db.tables.restaurant_menus = [
    { id: "menu-now", restaurant_id: H, status: "active" },
    { id: "menu-old", restaurant_id: H, status: "archived" },
  ];
  db.tables.menu_items = [];
  db.tables.cocktail_ingredients = [];
  db.tables.cocktails = [];
  db.tables.recipe_lines = [];
  db.tables.recipe_current = [];
  const svc = new ItemUsedInService({ supabase: db } as any);
  return { db, svc };
}

const line = (id: string, name: string, more: Record<string, any> = {}) => ({
  id,
  menu_id: "menu-now",
  restaurant_id: H,
  name,
  by_glass_price: 90,
  bottle_price: null,
  inventory_item_id: null,
  wine_library_id: null,
  status: "approved",
  ...more,
});

describe("ItemUsedInService (proposal I4/I11)", () => {
  it("(r102) a catalogue drink in more than 1000 other rows still finds the house's own cocktail", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.maxRows = 1000;
    db.tables.cocktails = [
      { id: "c-house", restaurant_id: H, name: "Unx Sour", deleted_at: null },
      ...Array.from({ length: 1200 }, (_, k) => ({ id: `c-other-${k}`, restaurant_id: null, name: `Other ${k}`, deleted_at: null })),
    ];
    db.tables.cocktail_ingredients = [
      ...Array.from({ length: 1200 }, (_, k) => ({ id: `a-${String(k).padStart(5, "0")}`, cocktail_id: `c-other-${k}`, beverage_id: "bev-1", quantity: 10, unit: "ml" })),
      { id: "z-house", cocktail_id: "c-house", beverage_id: "bev-1", quantity: 50, unit: "ml" },
    ];
    const out = await svc.usedIn(H, I);
    expect(out.inCocktails).toMatchObject({ readable: true });
    expect(out.inCocktails.lines).toEqual([expect.objectContaining({ cocktailId: "c-house", quantity: 50 })]);
  });

  it("(r102) a house with more than 1000 cocktails is read whole", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.maxRows = 1000;
    db.tables.cocktails = Array.from({ length: 1100 }, (_, k) => ({ id: `c${String(k).padStart(5, "0")}`, restaurant_id: H, name: `D${k}`, deleted_at: null }));
    db.tables.cocktail_ingredients = db.tables.cocktails.map((c, k) => ({ id: `i${String(k).padStart(5, "0")}`, cocktail_id: c.id, beverage_id: "bev-1", quantity: 5, unit: "ml" }));
    const out = await svc.usedIn(H, I);
    expect(out.inCocktails.lines).toHaveLength(1100);
  });

  it("(r102) one chunk of cocktails holding over 1000 matching ingredient rows is paged, not cut", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.maxRows = 1000;
    db.tables.cocktails = Array.from({ length: 100 }, (_, k) => ({ id: `c${String(k).padStart(3, "0")}`, restaurant_id: H, name: `D${k}`, deleted_at: null }));
    db.tables.cocktail_ingredients = Array.from({ length: 1200 }, (_, k) => ({ id: `i${String(k).padStart(5, "0")}`, cocktail_id: `c${String(k % 100).padStart(3, "0")}`, beverage_id: "bev-1", quantity: 5, unit: "ml" }));
    const out = await svc.usedIn(H, I);
    expect(out.inCocktails.lines).toHaveLength(1200);
  });

  it("(a) lists the linked menu line and the house cocktail; a same-named unlinked line is only in namedNotLinked", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.menu_items = [
      line("l-linked", "Unx (kadeh)", { inventory_item_id: I }),
      line("l-same-name", "ÜNX"),
      line("l-wildcard", "Un_"),
      line("l-archived", "Unx", { menu_id: "menu-old", inventory_item_id: I }),
    ];
    db.tables.cocktail_ingredients = [
      { id: "i-1", cocktail_id: "c-house", beverage_id: "bev-1", quantity: 50, unit: "ml" },
      { id: "i-2", cocktail_id: "c-catalogue", beverage_id: "bev-1", quantity: 40, unit: "ml" },
    ];
    db.tables.cocktails = [
      { id: "c-house", restaurant_id: H, name: "Unx Sour", deleted_at: null },
      { id: "c-catalogue", restaurant_id: null, name: "Catalogue Sour", deleted_at: null },
    ];

    const out = await svc.usedIn(H, I);

    expect(out.item).toEqual({ id: I, kind: "spirit", displayName: "Unx" });
    expect(out.soldAs).toMatchObject({ readable: true });
    expect(out.soldAs.lines).toEqual([
      expect.objectContaining({ menuItemId: "l-linked", linkedBy: "inventory_item_id", byGlassPrice: 90 }),
    ]);
    expect(out.inCocktails.lines).toEqual([{ cocktailId: "c-house", name: "Unx Sour", quantity: 50, unit: "ml" }]);
    expect(out.namedNotLinked.lines!.map((l) => l.menuItemId)).toEqual(["l-same-name"]);
  });

  it("(a3) a cocktail with a current recipe version shows none of its legacy rows; one without still shows them", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Campari", beverage_id: "bev-1", master_wine_id: null });
    db.tables.cocktails = [
      { id: "c-rebuilt", restaurant_id: H, name: "Negroni", deleted_at: null },
      { id: "c-legacy", restaurant_id: H, name: "Old Spritz", deleted_at: null },
    ];
    db.tables.cocktail_ingredients = [
      { id: "i1", cocktail_id: "c-rebuilt", beverage_id: "bev-1", quantity: 30, unit: "ml" },
      { id: "i2", cocktail_id: "c-legacy", beverage_id: "bev-1", quantity: 20, unit: "ml" },
    ];
    db.tables.recipe_current = [{ restaurant_id: H, cocktail_id: "c-rebuilt", version_id: "v-new" }];
    const out = await svc.usedIn(H, I);
    expect(out.inCocktails.lines).toEqual([{ cocktailId: "c-legacy", name: "Old Spritz", quantity: 20, unit: "ml" }]);
  });

  it("(a2) a house cocktail whose ingredient row is past the first 1,000 of the drink is still listed (PostgREST max_rows)", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Campari", beverage_id: "bev-c", master_wine_id: null });
    // 1,200 catalogue cocktails use Campari; the house's own is added last, after the catalogue load.
    db.tables.cocktails = [
      ...Array.from({ length: 1200 }, (_, k) => ({ id: `cat-${String(k).padStart(4, "0")}`, restaurant_id: null, name: `Cat ${k}`, deleted_at: null })),
      { id: "zz-house", restaurant_id: H, name: "House Negroni", deleted_at: null },
    ];
    db.tables.cocktail_ingredients = [
      ...Array.from({ length: 1200 }, (_, k) => ({ id: `ing-${String(k).padStart(4, "0")}`, cocktail_id: `cat-${String(k).padStart(4, "0")}`, beverage_id: "bev-c", quantity: 30, unit: "ml" })),
      { id: "ing-zz", cocktail_id: "zz-house", beverage_id: "bev-c", quantity: 30, unit: "ml" },
    ];
    // Like PostgREST: no read returns more than 1,000 rows.
    const real = db.from.bind(db);
    (db as any).from = (t: string) => {
      const q: any = real(t);
      const then = q.then.bind(q);
      q.then = (res: any, rej: any) => then((r: any) => res({ ...r, data: Array.isArray(r.data) ? r.data.slice(0, 1000) : r.data }), rej);
      return q;
    };
    const out = await svc.usedIn(H, I);
    expect(out.inCocktails).toMatchObject({ readable: true });
    expect(out.inCocktails.lines).toEqual([{ cocktailId: "zz-house", name: "House Negroni", quantity: 30, unit: "ml" }]);
  });

  it("(a) a wine is sold by its library link, and that line is not repeated as named-not-linked", async () => {
    const { db, svc } = seed({ kind: "wine", display_name: "Kavaklıdere", master_wine_id: "w-1", beverage_id: null });
    db.tables.menu_items = [
      line("l-lib", "Kavaklidere", { wine_library_id: "w-1" }),
      line("l-other-item", "Kavaklıdere", { wine_library_id: "w-1", inventory_item_id: "item-2" }),
    ];
    const out = await svc.usedIn(H, I);
    expect(out.soldAs.lines).toEqual([expect.objectContaining({ menuItemId: "l-lib", linkedBy: "wine_library_id" })]);
    expect(out.namedNotLinked.lines).toEqual([]);
  });

  it("(b) a failed menu read is null and unreadable, never []; the cocktail group still answers", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.failures.menu_items = "connection reset";
    const out = await svc.usedIn(H, I);
    expect(out.soldAs.readable).toBe(false);
    expect(out.soldAs.lines).toBeNull();
    expect(out.soldAs.source).toContain("could not be read");
    expect(out.namedNotLinked.lines).toBeNull();
    expect(out.inCocktails).toMatchObject({ readable: true, lines: [] });
  });

  it("a house whose only menu is a draft says it has no current menu, and never reads its lines", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: null, master_wine_id: null });
    db.tables.restaurant_menus = [{ id: "menu-draft", restaurant_id: H, status: "draft" }];
    db.tables.menu_items = [line("l-draft", "Unx", { menu_id: "menu-draft", inventory_item_id: I })];
    db.failures.menu_items = "a draft menu's lines must not be read";
    const out = await svc.usedIn(H, I);
    for (const group of [out.soldAs, out.namedNotLinked]) {
      expect(group).toMatchObject({ readable: true, lines: [] });
      expect(group.source).toMatch(/has no current menu/);
    }
  });

  it("an item of another house is not found", async () => {
    const { svc } = seed({ kind: "food", display_name: "Un", beverage_id: null, master_wine_id: null });
    await expect(svc.usedIn("house-2", I)).rejects.toMatchObject({ status: 404 });
  });

  describe("in drink recipes (ADR 0360, reverse of the line picker)", () => {
    const rl = (id: string, version: string, more: Record<string, any> = {}) => ({
      id, version_id: version, restaurant_id: H, inventory_id: I, position: 1,
      label: "Rakı", qty_entered: 40, unit_code: "ml", ...more,
    });
    const drinks = (db: FakeDb, n: number) => {
      db.tables.cocktails = Array.from({ length: n }, (_, k) => ({
        id: `c${k}`, restaurant_id: H, name: `Cocktail ${k}`, display_name: null, deleted_at: null,
      }));
    };

    it("(a) lists current-version lines of house cocktails only", async () => {
      const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: null, master_wine_id: null });
      db.tables.cocktails = [
        { id: "c-sour", restaurant_id: H, name: "sour", display_name: "Unx Sour", deleted_at: null },
        { id: "c-gone", restaurant_id: H, name: "Gone", display_name: null, deleted_at: "2027-01-01" },
        { id: "c-other", restaurant_id: "house-2", name: "Other", display_name: null, deleted_at: null },
      ];
      db.tables.recipe_current = [
        { restaurant_id: H, cocktail_id: "c-sour", version_id: "v-new" },
        { restaurant_id: H, cocktail_id: "c-gone", version_id: "v-gone" },
        { restaurant_id: "house-2", cocktail_id: "c-other", version_id: "v-other" },
      ];
      db.tables.recipe_lines = [
        rl("l1", "v-new", { label: "Unx 40", qty_entered: "40", unit_code: "ml" }),
        rl("l2", "v-old"),
        rl("l3", "v-gone"),
        rl("l4", "v-other", { restaurant_id: "house-2" }),
        rl("l5", "v-new", { inventory_id: "item-2" }),
      ];
      const out = await svc.usedIn(H, I);
      expect(out.inDrinkRecipes).toEqual({
        readable: true,
        source: "Drinks whose current recipe has a line linked to this item.",
        lines: [{ cocktailId: "c-sour", name: "Unx Sour", label: "Unx 40", qtyEntered: 40, unitCode: "ml" }],
      });
    });

    it("(b) a failed recipe_lines read is unreadable, never []", async () => {
      const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: null, master_wine_id: null });
      db.failures.recipe_lines = "relation recipe_lines does not exist";
      const out = await svc.usedIn(H, I);
      expect(out.inDrinkRecipes).toMatchObject({ readable: false, lines: null });
      expect(out.inDrinkRecipes.source).toContain("could not be read");
    });

    it("(b) a failed recipe_current read is unreadable, never []", async () => {
      const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: null, master_wine_id: null });
      db.tables.recipe_lines = [rl("l1", "v1")];
      db.failures.recipe_current = "boom";
      const out = await svc.usedIn(H, I);
      expect(out.inDrinkRecipes).toMatchObject({ readable: false, lines: null });
    });

    it("(c) 1,001 lines across 1,001 current cocktails all come back (paging and chunking)", async () => {
      const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: null, master_wine_id: null });
      drinks(db, 1001);
      db.tables.recipe_current = Array.from({ length: 1001 }, (_, k) => ({
        restaurant_id: H, cocktail_id: `c${k}`, version_id: `v${k}`,
      }));
      db.tables.recipe_lines = Array.from({ length: 1001 }, (_, k) => rl(`l${String(k).padStart(5, "0")}`, `v${k}`));
      const out = await svc.usedIn(H, I);
      expect(out.inDrinkRecipes.lines).toHaveLength(1001);
    });

    it("(d) says nothing about dish recipes: those are read from the dish route (ADR 0366)", async () => {
      const { svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: null, master_wine_id: null });
      const out = await svc.usedIn(H, I);
      // The old "Dish recipes are not recorded yet" note was false once dishes kept recipes.
      expect(out).not.toHaveProperty("recipes");
      expect(JSON.stringify(out)).not.toMatch(/not recorded yet/);
    });
  });
});

describe("the legacy cocktail group (cocktail_ingredients has no restaurant_id)", () => {
  /** PostgREST hands back at most 1,000 rows however many match. */
  const cap = (db: FakeDb) => {
    const real = db.from.bind(db);
    (db as any).from = (t: string) => {
      const q: any = real(t);
      const then = q.then.bind(q);
      q.then = (ok: any, no: any) => then((r: any) => ok({ ...r, data: r.data ? r.data.slice(0, 1000) : r.data }), no);
      return q;
    };
  };
  it("a house's three cocktails still show when another house's 1,200 lines of the same drink come first", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.cocktails = [
      ...["c1", "c2", "c3"].map((id) => ({ id, restaurant_id: H, name: `Mine ${id}`, display_name: null, deleted_at: null })),
      ...Array.from({ length: 1200 }, (_, k) => ({ id: `x${k}`, restaurant_id: "house-2", name: `Theirs ${k}`, display_name: null, deleted_at: null })),
    ];
    db.tables.cocktail_ingredients = [
      ...Array.from({ length: 1200 }, (_, k) => ({ cocktail_id: `x${k}`, beverage_id: "bev-1", quantity: 40, unit: "ml" })),
      ...["c1", "c2", "c3"].map((id) => ({ cocktail_id: id, beverage_id: "bev-1", quantity: 50, unit: "ml" })),
    ];
    cap(db);
    const out = await svc.usedIn(H, I);
    expect(out.inCocktails.readable).toBe(true);
    expect(out.inCocktails.lines!.map((l) => l.cocktailId).sort()).toEqual(["c1", "c2", "c3"]);
  });
  it("a cocktail with a versioned recipe is listed once, from that recipe; one with only old lines stays", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.cocktails = [
      { id: "c-new", restaurant_id: H, name: "New", display_name: null, deleted_at: null },
      { id: "c-old", restaurant_id: H, name: "Old", display_name: null, deleted_at: null },
    ];
    db.tables.cocktail_ingredients = [
      { cocktail_id: "c-new", beverage_id: "bev-1", quantity: 50, unit: "ml" },
      { cocktail_id: "c-old", beverage_id: "bev-1", quantity: 30, unit: "ml" },
    ];
    db.tables.recipe_current = [{ restaurant_id: H, cocktail_id: "c-new", version_id: "v1" }];
    db.tables.recipe_lines = [{ id: "l1", version_id: "v1", restaurant_id: H, inventory_id: I, position: 1, label: "Unx", qty_entered: 45, unit_code: "ml" }];
    const out = await svc.usedIn(H, I);
    expect(out.inDrinkRecipes.lines!.map((l) => l.cocktailId)).toEqual(["c-new"]);
    expect(out.inCocktails.lines!.map((l) => l.cocktailId)).toEqual(["c-old"]);
  });
  it("a cocktail whose versioned recipe dropped this good lists in neither group, however old its lines", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.cocktails = [{ id: "c-old", restaurant_id: H, name: "Old", display_name: null, deleted_at: null }];
    db.tables.cocktail_ingredients = [{ cocktail_id: "c-old", beverage_id: "bev-1", quantity: 90, unit: "ml" }];
    // v2 is current and has a line, but not one linked to this item.
    db.tables.recipe_current = [{ restaurant_id: H, cocktail_id: "c-old", version_id: "v2" }];
    db.tables.recipe_lines = [{ id: "l9", version_id: "v2", restaurant_id: H, inventory_id: "other", position: 1, label: "Soda", qty_entered: 90, unit_code: "ml" }];
    const out = await svc.usedIn(H, I);
    expect(out.inDrinkRecipes.lines).toEqual([]);
    expect(out.inCocktails.readable).toBe(true);
    expect(out.inCocktails.lines).toEqual([]);
  });
  describe("a current recipe that names this good on a stocked line with no link (r103 finding)", () => {
    const setup = (lines: Array<Record<string, any>>) => {
      const s = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
      s.db.tables.cocktails = [{ id: "c-conv", restaurant_id: H, name: "Converted", display_name: null, deleted_at: null }];
      s.db.tables.cocktail_ingredients = [{ cocktail_id: "c-conv", beverage_id: "bev-1", quantity: 50, unit: "ml" }];
      s.db.tables.recipe_current = [{ restaurant_id: H, cocktail_id: "c-conv", version_id: "v3" }];
      s.db.tables.recipe_lines = lines.map((l, k) => ({ id: `l${k}`, version_id: "v3", restaurant_id: H, position: k + 1, qty_entered: 50, unit_code: "ml", ...l }));
      return s;
    };
    it("keeps the old line and says it is named on the recipe, not linked", async () => {
      const { svc } = setup([{ role: "stocked", inventory_id: null, label: "Unx" }]);
      const out = await svc.usedIn(H, I);
      expect(out.inDrinkRecipes.lines).toEqual([]);
      expect(out.inCocktails.lines).toEqual([
        { cocktailId: "c-conv", name: "Converted", quantity: 50, unit: "ml", namedNotLinked: true },
      ]);
    });
    it("matches the label case-folded and trimmed", async () => {
      const { svc } = setup([{ role: "stocked", inventory_id: null, label: "  UNX " }]);
      const out = await svc.usedIn(H, I);
      expect(out.inCocktails.lines!.map((l) => l.cocktailId)).toEqual(["c-conv"]);
    });
    it("drops the old line when the unlinked line is another good, or is not a stocked line", async () => {
      const { svc } = setup([
        { role: "stocked", inventory_id: null, label: "Soda" },
        { role: "untracked", inventory_id: null, label: "Unx" },
      ]);
      const out = await svc.usedIn(H, I);
      expect(out.inCocktails.lines).toEqual([]);
    });
    it("does not read another house's unlinked line", async () => {
      const { db, svc } = setup([]);
      db.tables.recipe_lines = [{ id: "lx", version_id: "v3", restaurant_id: "house-2", position: 1, role: "stocked", inventory_id: null, label: "Unx", qty_entered: 1, unit_code: "ml" }];
      const out = await svc.usedIn(H, "item-1");
      expect(out.inCocktails.lines).toEqual([]);
    });
    it("keeps the old lines, unflagged, when the unlinked-line read failed", async () => {
      const { db, svc } = setup([{ role: "stocked", inventory_id: null, label: "Soda" }]);
      const real = db.from.bind(db);
      let calls = 0;
      (db as any).from = (t: string) => {
        if (t === "recipe_lines" && ++calls > 1) db.failures.recipe_lines = "boom";
        return real(t);
      };
      const out = await svc.usedIn(H, I);
      expect(out.inCocktails.lines!.map((l) => l.cocktailId)).toEqual(["c-conv"]);
      expect(out.inCocktails.withoutCurrentRecipe).toBeUndefined();
    });
  });
  it("says withoutCurrentRecipe only when the current-recipe read succeeded (r103 finding 5)", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.cocktails = [{ id: "c-old", restaurant_id: H, name: "Old", display_name: null, deleted_at: null }];
    db.tables.cocktail_ingredients = [{ cocktail_id: "c-old", beverage_id: "bev-1", quantity: 90, unit: "ml" }];
    const ok = await svc.usedIn(H, I);
    expect(ok.inCocktails.withoutCurrentRecipe).toBe(true);
    db.failures.recipe_current = "boom";
    const bad = await svc.usedIn(H, I);
    expect(bad.inCocktails.lines!.map((l) => l.cocktailId)).toEqual(["c-old"]);
    expect(bad.inCocktails.withoutCurrentRecipe).toBeUndefined();
  });
  it("keeps the old lines when the current-recipe read failed, since it cannot say which cocktails it covers", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.cocktails = [{ id: "c-old", restaurant_id: H, name: "Old", display_name: null, deleted_at: null }];
    db.tables.cocktail_ingredients = [{ cocktail_id: "c-old", beverage_id: "bev-1", quantity: 90, unit: "ml" }];
    db.failures.recipe_current = "boom";
    const out = await svc.usedIn(H, I);
    expect(out.inCocktails.lines!.map((l) => l.cocktailId)).toEqual(["c-old"]);
  });
  it("keeps both groups when the versioned read failed, since it cannot say which cocktails it covers", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.cocktails = [{ id: "c-new", restaurant_id: H, name: "New", display_name: null, deleted_at: null }];
    db.tables.cocktail_ingredients = [{ cocktail_id: "c-new", beverage_id: "bev-1", quantity: 50, unit: "ml" }];
    db.failures.recipe_lines = "boom";
    const out = await svc.usedIn(H, I);
    expect(out.inDrinkRecipes.readable).toBe(false);
    expect(out.inCocktails.lines!.map((l) => l.cocktailId)).toEqual(["c-new"]);
  });
});

describe("ItemUsedInService reads its groups at once (the drawer waits for the slowest, not the sum)", () => {
  it("starts the drink reads while the menu read is still out, and still answers every group", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Unx", beverage_id: "bev-1", master_wine_id: null });
    db.tables.menu_items = [line("l-linked", "Unx (kadeh)", { inventory_item_id: I })];
    const started: string[] = [];
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const real = db.from.bind(db);
    (db as any).from = (t: string) => {
      started.push(t);
      const q: any = real(t);
      if (t === "restaurant_menus") {
        const then = q.then.bind(q);
        q.then = (ok: any, no: any) => gate.then(() => then(ok, no));
      }
      return q;
    };
    const pending = svc.usedIn(H, I);
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    // The menu read is held; the cocktail card and recipe reads have already gone out.
    expect(started).toContain("restaurant_menus");
    expect(started).toContain("cocktails");
    expect(started).toContain("recipe_lines");
    expect(started).not.toContain("menu_items");
    open();
    const out = await pending;
    expect(out.soldAs.lines!.map((l) => l.menuItemId)).toEqual(["l-linked"]);
    expect(out.inDrinkRecipes).toMatchObject({ readable: true, lines: [] });
  });
});

describe("At the till (r109 g3)", () => {
  const button = (id: string, more: Record<string, any> = {}) => ({
    id, restaurant_id: H, inventory_id: I, source: "square", external_item_id: id, item_name: "Gin & Tonic",
    category: "Cocktails", sale_unit: "glass", is_wine: false, master_wine_id: null, ...more,
  });

  it("atTill reads only this house and this good", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Gin", beverage_id: null, master_wine_id: null });
    (db.tables as any).pos_item_mappings = [
      button("b-1"),
      button("b-other-house", { restaurant_id: "house-2" }),
      button("b-other-good", { inventory_id: "item-9" }),
      button("b-unmapped", { inventory_id: null }),
    ];
    const out = await svc.usedIn(H, I);
    expect(out.atTill).toEqual({
      readable: true,
      lines: [{ id: "b-1", source: "square", itemName: "Gin & Tonic", category: "Cocktails", saleUnit: "glass" }],
      source: expect.any(String),
    });
  });

  it("reads more than a page of buttons whole", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Gin", beverage_id: null, master_wine_id: null });
    (db.tables as any).pos_item_mappings = Array.from({ length: 1001 }, (_, i) => button(`b-${String(i).padStart(5, "0")}`));
    const out = await svc.usedIn(H, I);
    expect(out.atTill.lines).toHaveLength(1001);
  });

  it("a failed read is failed, never an empty list", async () => {
    const { db, svc } = seed({ kind: "spirit", display_name: "Gin", beverage_id: null, master_wine_id: null });
    db.failures.pos_item_mappings = "timeout";
    const out = await svc.usedIn(H, I);
    expect(out.atTill).toMatchObject({ readable: false, lines: null });
  });
});

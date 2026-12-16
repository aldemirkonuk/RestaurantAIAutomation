import { menuDiff, toMinor, type DiffLine } from "./menu-diff";

const dish = (name: string, price: number | string | null, over: Partial<DiffLine> = {}): DiffLine => ({
  name,
  category: "Çorbalar",
  kind: "kitchen",
  bottle_price: price,
  ...over,
});

describe("menuDiff -- what a new menu changes for the dishes (r111 menu-g2)", () => {
  it("says a moved price in minor units, was -> now", () => {
    const d = menuDiff([dish("Mercimek çorbası", 180)], [dish("Mercimek çorbası", "210.00")]);
    expect(d.changed).toEqual([
      { name: "Mercimek çorbası", section: "Çorbalar", priceKind: "bottle", wasMinor: 18000, nowMinor: 21000, how: "moved" },
    ]);
    expect([d.added, d.gone, d.notCompared]).toEqual([[], [], []]);
  });

  it("r113 menu-r113-7: a line's printed options never move what menuDiff says: not a change, not a new line", () => {
    const opts = (delta_minor: number) => ({ printed_options: [{ label: "add cheddar", delta_minor, price_kind: "add" }] }) as Partial<DiffLine>;
    const plain = menuDiff([dish("Burger", 300)], [dish("Burger", 300)]);
    expect(menuDiff([dish("Burger", 300, opts(4000))], [dish("Burger", 300, opts(6000))])).toEqual(plain);
    expect(menuDiff([dish("Burger", 300)], [dish("Burger", 300, opts(4000))])).toEqual(plain);
    expect(plain).toEqual({ changed: [], added: [], gone: [], notCompared: [] });
  });

  it("pairs by the folded name and section (Turkish İ, case, accents, spaces)", () => {
    const d = menuDiff([dish("İSKENDER  kebap", 300, { category: "ANA YEMEK" })], [dish("iskender kebap", 300, { category: "Ana yemek" })]);
    expect(d).toEqual({ changed: [], added: [], gone: [], notCompared: [] });
  });

  it("the same name in another section is another dish: new and not on this menu", () => {
    const d = menuDiff([dish("Salata", 90, { category: "Mezeler" })], [dish("Salata", 90, { category: "Ana yemek" })]);
    expect(d.added).toEqual([{ name: "Salata", section: "Ana yemek" }]);
    expect(d.gone).toEqual([{ name: "Salata", section: "Mezeler" }]);
    expect(d.changed).toEqual([]);
  });

  it("a key twice on either menu is not compared and never paired", () => {
    const twiceBefore = menuDiff([dish("Pilav", 50), dish("Pilav", 60)], [dish("Pilav", 70)]);
    expect(twiceBefore.notCompared).toEqual([{ name: "Pilav", section: "Çorbalar", why: "twice" }]);
    expect([twiceBefore.changed, twiceBefore.added, twiceBefore.gone]).toEqual([[], [], []]);
    const twiceAfter = menuDiff([dish("Pilav", 50)], [dish("Pilav", 70), dish("pilav", 80)]);
    expect(twiceAfter.notCompared).toEqual([{ name: "Pilav", section: "Çorbalar", why: "twice" }]);
    expect(twiceAfter.changed).toEqual([]);
  });

  it("null -> value is 'now priced', value -> null is 'no longer priced', neither is a move", () => {
    const d = menuDiff([dish("Ayran", null), dish("Çay", 20)], [dish("Ayran", 25), dish("Çay", null)]);
    expect(d.changed.map((c) => [c.name, c.wasMinor, c.nowMinor, c.how])).toEqual([
      ["Ayran", null, 2500, "now_priced"],
      ["Çay", 2000, null, "no_longer_priced"],
    ]);
    expect(d.changed.some((c) => c.how === "moved")).toBe(false);
  });

  it("float noise is never a change; a glass price compares on its own", () => {
    const d = menuDiff([dish("Su", 0.1 + 0.2, { by_glass_price: 5 })], [dish("Su", "0.30", { by_glass_price: 6 })]);
    expect(d.changed).toEqual([{ name: "Su", section: "Çorbalar", priceKind: "glass", wasMinor: 500, nowMinor: 600, how: "moved" }]);
  });

  it("a line printed in another money is not compared", () => {
    const d = menuDiff([dish("Künefe", 150)], [dish("Künefe", 9, { price_currency: "eur" })], "TRY");
    expect(d.notCompared).toEqual([{ name: "Künefe", section: "Çorbalar", why: "other_money" }]);
    expect(d.changed).toEqual([]);
    // The house's own money is compared.
    expect(menuDiff([dish("Künefe", 150)], [dish("Künefe", 160, { price_currency: "try" })], "TRY").changed).toHaveLength(1);
  });

  it("drinks pair by producer and vintage too", () => {
    const wine = (vintage: string, price: number): DiffLine => ({ name: "Barolo", category: "Red", kind: "drink", producer: "Vietti", vintage, bottle_price: price });
    const d = menuDiff([wine("2015", 80)], [wine("2018", 90)]);
    expect(d.added).toEqual([{ name: "Barolo", section: "Red" }]);
    expect(d.gone).toEqual([{ name: "Barolo", section: "Red" }]);
    expect(d.changed).toEqual([]);
  });

  it("1001-line menus: every line past the 1000th is still compared", () => {
    const before = Array.from({ length: 1001 }, (_, i) => dish(`Yemek ${i}`, 100));
    const after = Array.from({ length: 1001 }, (_, i) => dish(`Yemek ${i}`, i === 1000 ? 120 : 100));
    const d = menuDiff(before, after);
    expect(d.changed).toEqual([{ name: "Yemek 1000", section: "Çorbalar", priceKind: "bottle", wasMinor: 10000, nowMinor: 12000, how: "moved" }]);
    expect([d.added.length, d.gone.length, d.notCompared.length]).toEqual([0, 0, 0]);
  });

  it("toMinor reads blanks as null", () => {
    expect([toMinor(null), toMinor(""), toMinor("x"), toMinor(180.1)]).toEqual([null, null, null, 18010]);
  });
});

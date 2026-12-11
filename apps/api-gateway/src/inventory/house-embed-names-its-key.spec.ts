import { readFileSync } from "fs";
import { join } from "path";

/**
 * Merge-train B4 walk (2026-12-04): GET /inventory/:rid/item/:itemId answered
 * 500 "Could not embed because more than one relationship was found for
 * 'restaurant_inventory' and 'restaurants'". Tables added in the train hold
 * keys to both (procurement_line_parts, recipe_lines, item_allergens, ...), so
 * PostgREST no longer knows which path a bare `restaurants (...)` embed means.
 * Every embed of the house from a good names the good's own key.
 */
describe("a good's house is embedded through the good's own key", () => {
  const src = readFileSync(join(__dirname, "inventory.service.ts"), "utf8");

  it("no bare restaurants embed is left in the inventory service", () => {
    expect(src.match(/[,`"]\s*restaurants\s*\(/g) ?? []).toEqual([]);
  });

  it("the hinted embeds are the ones that read the pour and the unit", () => {
    const hinted = src.match(
      /restaurants!restaurant_inventory_restaurant_id_fkey \(default_pour_ml, measurement_unit\)/g,
    );
    expect((hinted ?? []).length).toBeGreaterThanOrEqual(12);
  });
});

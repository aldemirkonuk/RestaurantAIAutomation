# 0412 — A dish sale draws its foods

- **Status:** Proposed (2026-12-07). The session's call under the 2026-11-07 /goal (founder delegated every fork); a lock is the founder's.
- **Date:** 2026-12-07
- **Decider:** executor (r113 inventory-fix builder, item inventory-r113-1)
- **Keywords:** dish, recipe draw, pos_item_mappings.dish_id, record_recipe_draw, void, comp, food usage
- **Links:** DD-r102-31, DD-r103-18 (re-filed DD-r105-22); ADR 0360 (recipes), ADR 0366 (a dish has a recipe, migration 20270803100000); migration 20271015100000 (a button names its drink recipe) and 20271020100000..120000 (the recipe draw writers); ADR 0141 (house checks); ADR 0011/0020 (queue, never guess).

## Context

A till button could name a shelf item (`inventory_id`) or a drink recipe (`cocktail_id`). A dish has had a recipe since ADR 0366 (`recipe_versions.dish_id`, `recipe_current_dish`), but no button could say which dish it sells, so `pos-hub.service.ts` skipped every food line ("A dish has no recipe link yet"). Every food's Usage, Days of cover and below-par moved only when someone counted. DD-r103-18 named two prerequisites: the drinks' recipe draw (#1908) and the dish recipe schema. Both are on main (checked 2026-12-07 on b13c9091d: `applyRecipeLine`, `record_recipe_draw`, `recipe_current_dish`).

Invariants (written before the code):

- **D1** A button names at most one thing it draws: a shelf item, a drink recipe or a dish. One sale is never booked twice.
- **D2** The dish is of the button's house, by the database as well as the writer.
- **D3** A removed dish draws nothing; a dish with no recipe draws nothing. Both queue the line as `unmapped` with a sentence.
- **D4** A sale of n serves of a version yielding Y takes n x qty / Y of each stocked line, all or nothing, in exact integer micro base units (the drinks' planner, I1-I7, unchanged).
- **D5** A void gives back what its sale booked under the sale's key, never a re-read recipe.
- **D6** A comped line draws like a paid one: the plate left the kitchen. The cost row is unaffected by this ADR.

## Decision

1. **`pos_item_mappings.dish_id`** (migration 20290615113000), with a composite FK `(dish_id, restaurant_id) -> dishes(id, restaurant_id)` `ON DELETE SET NULL (dish_id)`, and `pos_item_mappings_draws_one_thing` widened to `num_nonnulls(inventory_id, cocktail_id, dish_id) <= 1`.
2. **The one writer** (`PosHubService.upsertItemMapping`) reads `dish_id` (`dishIdOf`: a uuid, never with an item, a recipe or `is_wine`) and refuses a dish not live in the caller's house (`assertDishBelongsToRestaurant`: 403, a failed read 422).
3. **The draw rule**: a closed line whose mapping names a dish goes through the same `applyRecipeLine` / `sellRecipeLine` / `record_recipe_draw` as a drink, with `RecipeOwner {kind:'dish'}`. The reader checks the dish is live in the house, then reads `recipe_current_dish`; `p_cocktail_id` is NULL and the version id names the dish. No new SQL function.
4. **The catalog matcher** treats a dish-mapped button as mapped: auto-map never overwrites it.
5. **`pos_checks.items`** carries `dish_id` per line, as it carries `cocktail_id`, for later readers.

## Rejected

- **A separate `record_dish_draw` RPC.** The drinks' writer already takes any version of the house and keeps its carry per good; a second writer would split the carry and the void path.
- **A `dish_id` column on `recipe_draws`.** The version id already names the dish (`recipe_versions.dish_id`); a reader joins it. A column would be a second truth.
- **A plain FK `dish_id -> dishes(id)` with the house checked only by the writer** (the cocktail precedent). `dishes` has a `(id, restaurant_id)` key; the database can say "same house", so it does.
- **`ON DELETE SET NULL` without a column list.** `restaurant_id` is NOT NULL; nulling the whole key would fail the delete.
- **Skipping comped lines.** Food given away still left the shelf; skipping it would read as theft in the variance.
- **Drawing a dish line whose recipe has an unlinked or wrong-unit line, minus that line.** All or nothing (ADR 0360 F6): a part-drawn tart blames the missing butter on the next count.

## Consequences

- A house must map its dish buttons (web: Map POS buttons, the stacked web half). Until then nothing changes.
- Deploy order: the gateway reads `pos_item_mappings.dish_id`; the migration must be applied before the gateway that selects it, as for `cocktail_id`. A gateway on a database without the column would read every mapping as failed and queue lines as unmapped (loud, not silent).
- Not verified here: a live till sale on a local stack; Toast's own path (it calls the same service).

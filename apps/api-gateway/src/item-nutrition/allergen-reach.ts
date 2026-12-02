import { rowAllergens } from "../recipes/dishes.service";
import { madeLineNutrition } from "../recipes/made-line-nutrition";
import { ALLERGENS, type Allergen, type AllergenStatus } from "../recipes/recipe-nutrition";

/**
 * Allergen reach (r111 inventory g3): which CURRENT recipes a good's allergens
 * reach, and what a change to its allergens would change, before it is saved.
 *
 * The walk goes up from the good: the dishes and drinks whose current version
 * links it (level 1), then the dishes and drinks that draw one of those as a
 * house-made component (level 2, 3), at most REACH_DEPTH levels, never the
 * same recipe twice. Each reached recipe's allergens are then worked out by
 * the SAME helpers the /dishes and /cocktails list column uses (rowAllergens
 * over madeLineNutrition), so the card, the preview and the list say one
 * thing for one recipe. A recipe whose component could not be read is
 * `unread`, never free. This house's rows only, chunked and paged past the
 * 1,000-row cap. Allergens are not money: every role that reads the item
 * reads its reach; the preview is gated like the save it previews.
 */
export const REACH_DEPTH = 3;
const PAGE = 1000;
const CHUNK = 20;

interface Client {
  from(table: string): any;
}
type Row = Record<string, any>;
export type Statement = { allergen: string; status: string };

export interface ReachedRecipe {
  kind: "dish" | "cocktail";
  id: string;
  name: string;
  /** 1 links the good itself; 2 and 3 draw it through a house-made component. */
  level: number;
  /** The component it reaches this recipe through, by name; null at level 1. */
  through: string | null;
  /** The recipe's 14 allergens by the list's rule, or null when they could not be read. */
  allergens: Record<Allergen, AllergenStatus> | null;
}

export interface AllergenReach {
  recipes: ReachedRecipe[];
  /** Per allergen the good states contains or may contain: the recipes it reaches. */
  reach: Array<{ allergen: Allergen; status: AllergenStatus; recipes: Array<{ kind: "dish" | "cocktail"; id: string; name: string; through: string | null }> }>;
}

export interface ReachChange {
  kind: "dish" | "cocktail";
  recipeId: string;
  name: string;
  allergen: Allergen;
  before: AllergenStatus;
  after: AllergenStatus;
}

const chunks = <T>(xs: T[], n = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

async function all(read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

async function byChunks(ids: string[], read: (ids: string[]) => (from: number, to: number) => PromiseLike<any>): Promise<Row[]> {
  if (!ids.length) return [];
  return (await Promise.all(chunks(ids).map((part) => all(read(part))))).flat();
}

const LINE_COLUMNS = "id, version_id, position, label, role, inventory_id, component_dish_id, qty_base, base_unit";

/** The recipes reached and everything needed to work out their allergens. Throws on a failed read. */
export async function readReachGraph(client: Client, restaurantId: string, itemId: string) {
  type Owner = { kind: "dish" | "cocktail"; id: string; version: string; level: number; through: string | null };
  const owners = new Map<string, Owner>();
  const dishNames = new Map<string, string>();
  // Level 1 starts from lines that link the good; later levels from lines that draw a reached dish.
  let frontier: Array<{ id: string; name: string | null }> = [{ id: itemId, name: null }];
  for (let level = 1; level <= REACH_DEPTH && frontier.length; level++) {
    const via = new Map(frontier.map((f) => [f.id, f.name]));
    const lines = await byChunks([...via.keys()], (ids) => (from, to) =>
      client
        .from("recipe_lines")
        .select("id, version_id, inventory_id, component_dish_id")
        .eq("restaurant_id", restaurantId)
        .in(level === 1 ? "inventory_id" : "component_dish_id", ids)
        .order("id", { ascending: true })
        .range(from, to),
    );
    const versions = [...new Set(lines.map((l) => l.version_id as string))];
    const [dishPointers, drinkPointers] = await Promise.all([
      byChunks(versions, (ids) => (from, to) =>
        client.from("recipe_current_dish").select("dish_id, version_id").eq("restaurant_id", restaurantId).in("version_id", ids).order("dish_id", { ascending: true }).range(from, to),
      ),
      byChunks(versions, (ids) => (from, to) =>
        client.from("recipe_current").select("cocktail_id, version_id").eq("restaurant_id", restaurantId).in("version_id", ids).order("cocktail_id", { ascending: true }).range(from, to),
      ),
    ]);
    const ownerOf = new Map<string, { kind: "dish" | "cocktail"; id: string }>();
    for (const p of dishPointers) ownerOf.set(p.version_id, { kind: "dish", id: p.dish_id });
    for (const p of drinkPointers) ownerOf.set(p.version_id, { kind: "cocktail", id: p.cocktail_id });
    const reached: Owner[] = [];
    for (const l of lines) {
      const o = ownerOf.get(l.version_id);
      if (!o) continue; // an older version: not what the house makes now
      const key = `${o.kind}:${o.id}`;
      if (owners.has(key)) continue; // listed already at a shallower level, or a loop
      const through = level === 1 ? null : (via.get(l.component_dish_id) ?? null);
      const owner = { ...o, version: l.version_id as string, level, through };
      owners.set(key, owner);
      reached.push(owner);
    }
    const dishIds = reached.filter((o) => o.kind === "dish").map((o) => o.id);
    const named = await byChunks(dishIds, (ids) => (from, to) =>
      client.from("dishes").select("id, name").eq("restaurant_id", restaurantId).is("deleted_at", null).in("id", ids).order("id", { ascending: true }).range(from, to),
    );
    for (const d of named) dishNames.set(d.id, d.name);
    frontier = dishIds.filter((id) => dishNames.has(id)).map((id) => ({ id, name: dishNames.get(id)! }));
  }

  const list = [...owners.values()];
  const versionIds = [...new Set(list.map((o) => o.version))];
  const drinkIds = list.filter((o) => o.kind === "cocktail").map((o) => o.id);
  const [versions, lines, drinks] = await Promise.all([
    byChunks(versionIds, (ids) => (from, to) =>
      client.from("recipe_versions").select("id, dish_id, cocktail_id, yield_serves").eq("restaurant_id", restaurantId).in("id", ids).order("id", { ascending: true }).range(from, to),
    ),
    byChunks(versionIds, (ids) => (from, to) =>
      client.from("recipe_lines").select(LINE_COLUMNS).eq("restaurant_id", restaurantId).in("version_id", ids).order("id", { ascending: true }).range(from, to),
    ),
    byChunks(drinkIds, (ids) => (from, to) =>
      client.from("cocktails").select("id, name, display_name").eq("restaurant_id", restaurantId).is("deleted_at", null).in("id", ids).order("id", { ascending: true }).range(from, to),
    ),
  ]);
  const drinkNames = new Map(drinks.map((d) => [d.id as string, ((d.display_name as string | null)?.trim() || d.name) as string]));
  const serves = new Map(versions.map((v) => [v.id as string, Number(v.yield_serves)]));
  // As the list reads it: a pointer whose version is not this owner's is not read as a recipe.
  const versionOwner = new Map(versions.map((v) => [v.id as string, (v.dish_id ?? v.cocktail_id) as string | null]));
  const linesOf = new Map<string, Row[]>();
  for (const l of lines) linesOf.set(l.version_id, [...(linesOf.get(l.version_id) ?? []), l]);
  const itemIds = [...new Set(lines.map((l) => l.inventory_id).filter(Boolean))] as string[];
  const stated = await byChunks(itemIds, (ids) => (from, to) =>
    client.from("item_allergens").select("id, inventory_id, allergen, status").eq("restaurant_id", restaurantId).in("inventory_id", ids).order("id", { ascending: true }).range(from, to),
  );
  const statements = new Map<string, Statement[]>();
  for (const a of stated) statements.set(a.inventory_id, [...(statements.get(a.inventory_id) ?? []), { allergen: a.allergen, status: a.status }]);

  const recipes = list
    .map((o) => ({ ...o, name: o.kind === "dish" ? dishNames.get(o.id) : drinkNames.get(o.id) }))
    .filter((o): o is Owner & { name: string } => !!o.name && versionOwner.get(o.version) === o.id); // gone, or not its own version
  const componentIds = [...new Set(lines.map((l) => l.component_dish_id).filter(Boolean))] as string[];
  return { recipes, serves, linesOf, statements, componentIds };
}

export type ReachGraph = Awaited<ReturnType<typeof readReachGraph>>;

/** Each reached recipe's allergens by the list's rule; `override` reads the good as it would be stated. */
export async function recipeAllergens(
  client: Client,
  restaurantId: string,
  g: ReachGraph,
  override: { inventoryId: string; allergens: Statement[] } | null,
): Promise<ReachedRecipe[]> {
  const statements = new Map(g.statements);
  if (override) statements.set(override.inventoryId, override.allergens);
  let made: Awaited<ReturnType<typeof madeLineNutrition>> | null = new Map();
  if (g.componentIds.length) {
    made = await madeLineNutrition(client, restaurantId, g.componentIds, { figures: false, override: override ?? undefined }).catch(() => null);
  }
  return g.recipes
    .map((r) => {
      const rows = [...(g.linesOf.get(r.version) ?? [])].sort((a, b) => a.position - b.position);
      const a = rowAllergens(rows, g.serves.get(r.version) ?? 1, statements, made);
      return { kind: r.kind, id: r.id, name: r.name, level: r.level, through: r.through, allergens: a.readable ? a.status : null };
    })
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

const CARRIES = new Set<AllergenStatus>(["contains", "may_contain"]);

/** Per allergen the good carries, the recipes whose own allergens carry it. Pure. */
export function reachOf(own: Statement[], recipes: ReachedRecipe[]): AllergenReach["reach"] {
  const out: AllergenReach["reach"] = [];
  for (const a of ALLERGENS) {
    const status = own.find((s) => s.allergen === a)?.status as AllergenStatus | undefined;
    if (!status || !CARRIES.has(status)) continue;
    out.push({
      allergen: a,
      status,
      recipes: recipes
        .filter((r) => r.allergens && CARRIES.has(r.allergens[a]))
        .map((r) => ({ kind: r.kind, id: r.id, name: r.name, through: r.through })),
    });
  }
  return out;
}

/** The rows a save would change: one per recipe and allergen whose status moves. Unread recipes are counted apart. Pure. */
export function changesOf(before: ReachedRecipe[], after: ReachedRecipe[]): { changes: ReachChange[]; unread: number } {
  const was = new Map(before.map((r) => [`${r.kind}:${r.id}`, r]));
  const changes: ReachChange[] = [];
  let unread = 0;
  for (const r of after) {
    const b = was.get(`${r.kind}:${r.id}`);
    if (!b?.allergens || !r.allergens) {
      unread++;
      continue;
    }
    for (const a of ALLERGENS) {
      if (b.allergens[a] !== r.allergens[a]) {
        changes.push({ kind: r.kind, recipeId: r.id, name: r.name, allergen: a, before: b.allergens[a], after: r.allergens[a] });
      }
    }
  }
  return { changes, unread };
}

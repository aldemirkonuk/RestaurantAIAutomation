import type { BaseUnit } from "./recipe-cost";

/**
 * Drawn by (r111 inventory g2): the dishes and drinks whose CURRENT recipe
 * draws a house-made component, walked upward at most DRAWN_BY_DEPTH levels
 * (syrup -> batch mix -> drink). The other way round from
 * used-in-through-a-component.ts, which starts from a good on the shelf.
 *
 * A drawer that is itself a component (a dish with a yield) is said per
 * batch; any other per serve (line qty / the drawer's yield_serves). A loop
 * (A draws B, B draws A) is never walked twice: the answer says `cycle`.
 * Quantities only, never money: every role that reads the sheet reads it.
 */
export const DRAWN_BY_DEPTH = 3;
export const DRAWN_BY_UNREAD = "Which recipes draw this could not be read just now.";

export type DrawnWhy = "unit_mismatch" | "no_yield" | "no_serves";

export interface Drawer {
  kind: "dish" | "cocktail";
  id: string;
  name: string;
  /** 1 draws the component itself; 2 and 3 draw it through another component. */
  level: number;
  /** The component it is drawn through (level 2 and 3), by name; null at level 1. */
  through: string | null;
  /** The component in one serve (or one batch, see `per`), in `unit`; null with `why`. */
  amount: number | null;
  unit: BaseUnit | null;
  per: "serve" | "batch" | null;
  why: DrawnWhy | null;
}

export interface DrawnLine {
  version_id: string;
  qty_base: number | string | null;
  base_unit: string | null;
  component_dish_id: string | null;
}

export interface DrawnGraph {
  target: string;
  /** Current lines that draw each component, keyed by the component drawn. */
  drawing: Map<string, DrawnLine[]>;
  /** Who owns each current drawing version now. */
  ownerOf: Map<string, { kind: "dish" | "cocktail"; id: string }>;
  /** This house's live dishes: name and what one batch makes. */
  dishes: Map<string, { name: string; yieldQtyBase: number | null; yieldBaseUnit: string | null }>;
  /** This house's live drinks, by id. */
  drinks: Map<string, string>;
  /** Serves a drawing version makes, by version id. */
  serves: Map<string, number | null>;
}

type Amount = { qty: number; unit: BaseUnit } | { why: DrawnWhy };

const round2 = (n: number) => Math.round(n * 100) / 100;

function add(a: Amount | null, b: Amount): Amount {
  if (a === null) return b;
  if ("why" in a) return a;
  if ("why" in b) return b;
  if (a.unit !== b.unit) return { why: "unit_mismatch" };
  return { qty: a.qty + b.qty, unit: a.unit };
}

/**
 * The drawers, shallowest first; a drawer reached two ways is listed once, at its
 * shallowest level, and what it draws through the deeper way is added to its amount
 * (a Negroni that takes syrup itself AND through a mix draws both). Pure.
 */
export function drawnByOf(g: DrawnGraph): { drawers: Drawer[]; cycle: boolean } {
  let cycle = false;
  const seen = new Set<string>([`dish:${g.target}`]);
  // The target in one batch of each component on the frontier; the target itself is one whole "batch".
  // Each frontier node carries the path it was reached by, so a drawer already on that path is a loop.
  type At = { inBatch: Amount | null; name: string | null; path: Set<string> };
  let frontier = new Map<string, At>([[g.target, { inBatch: null, name: null, path: new Set([g.target]) }]]);
  type Found = { kind: "dish" | "cocktail"; id: string; version: string; batch: Amount | null; through: string | null; path: Set<string>; level: number; name: string };
  const entries = new Map<string, Found>();

  for (let level = 1; level <= DRAWN_BY_DEPTH && frontier.size > 0; level++) {
    const found = new Map<string, Omit<Found, "level" | "name">>();
    const again = new Map<string, At>(); // drawers listed at a shallower level, reached again by this one
    for (const [node, at] of frontier) {
      const info = node === g.target ? null : g.dishes.get(node);
      for (const l of g.drawing.get(node) ?? []) {
        const o = g.ownerOf.get(l.version_id);
        if (!o) continue; // an older version: not what the house makes now
        const k = `${o.kind}:${o.id}`;
        if (o.kind === "dish" && at.path.has(o.id)) {
          cycle = true; // A draws B and B draws A: never walked twice
          continue;
        }
        if (seen.has(k) && !found.has(k) && !entries.has(k)) continue; // unlisted (off the list)
        let part: Amount;
        if (level === 1) {
          part = { qty: Number(l.qty_base), unit: l.base_unit as BaseUnit };
        } else if (!info || info.yieldQtyBase === null || !(info.yieldQtyBase > 0) || !info.yieldBaseUnit) {
          part = { why: "no_yield" };
        } else if (l.base_unit !== info.yieldBaseUnit) {
          part = { why: "unit_mismatch" };
        } else if (!at.inBatch || "why" in at.inBatch) {
          part = at.inBatch ?? { why: "no_yield" };
        } else {
          part = { qty: (Number(l.qty_base) / info.yieldQtyBase) * at.inBatch.qty, unit: at.inBatch.unit };
        }
        const prior = entries.get(k);
        if (prior) {
          // Listed at a shallower level: keep it there, add this way's share, and walk this way on.
          prior.batch = add(prior.batch, part);
          if (o.kind === "dish") {
            const was = again.get(o.id);
            again.set(o.id, { inBatch: was?.inBatch ? add(was.inBatch, part) : part, name: prior.name, path: new Set([...at.path, node, o.id]) });
          }
          continue;
        }
        const cur = found.get(k) ?? { ...o, version: l.version_id, batch: null, through: level === 1 ? null : at.name, path: new Set([...at.path, node]) };
        cur.batch = add(cur.batch, part);
        found.set(k, cur);
      }
    }
    const next = new Map<string, At>(again);
    for (const [k, f] of found) {
      seen.add(k);
      const name = f.kind === "dish" ? g.dishes.get(f.id)?.name : g.drinks.get(f.id);
      if (!name) continue; // taken off the list, or another house's
      entries.set(k, { ...f, level, name });
      if (f.kind === "dish") next.set(f.id, { inBatch: f.batch, name, path: new Set([...f.path, f.id]) });
    }
    frontier = next;
  }

  const drawers: Drawer[] = [...entries.values()]
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
    .map((f) => {
      const dish = f.kind === "dish" ? g.dishes.get(f.id) : undefined;
      const isComponent = !!dish && dish.yieldQtyBase !== null && dish.yieldQtyBase > 0;
      let amount: Amount | null = f.batch;
      let per: "serve" | "batch" | null = isComponent ? "batch" : "serve";
      if (amount && !("why" in amount) && !isComponent) {
        const serves = g.serves.get(f.version) ?? null;
        amount = serves !== null && serves > 0 ? { qty: amount.qty / serves, unit: amount.unit } : { why: "no_serves" };
      }
      if (amount && "why" in amount) per = null;
      return {
        kind: f.kind,
        id: f.id,
        name: f.name,
        level: f.level,
        through: f.through,
        amount: amount && !("why" in amount) ? round2(amount.qty) : null,
        unit: amount && !("why" in amount) ? amount.unit : null,
        per,
        why: amount && "why" in amount ? amount.why : amount === null ? "no_serves" : null,
      };
    });
  return { drawers, cycle };
}

/** Up to three names, then how many more: "A, B, C and 2 more". */
function nameList(names: string[]): string {
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0];
}

/** The refusal a remove gets while current recipes draw the component: up to three named. */
export function drawnRefusal(names: string[]): string {
  return names.length === 1
    ? `${nameList(names)} draws this; take it out of it first. Nothing was removed.`
    : `${nameList(names)} draw this; take it out of them first. Nothing was removed.`;
}

/** The reason a bulk take-off keeps a component a current recipe draws (r112 inventory-7). */
export function drawnSkipped(names: string[]): string {
  if (names.length === 0) return "A recipe draws it; take it out of it first.";
  return names.length === 1
    ? `${nameList(names)} draws it; take it out of it first.`
    : `${nameList(names)} draw it; take it out of them first.`;
}

/**
 * The refusal a remove gets when a recipe started drawing the component after
 * the sheet's check (r112 inventory-7): the lock saw it, the dish stays.
 */
export function drawnMeanwhile(names: string[]): string {
  if (names.length === 0) return "A recipe started drawing this while you were editing. Nothing was removed.";
  return `${nameList(names)} started drawing this while you were editing. Nothing was removed.`;
}

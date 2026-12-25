/**
 * A house good whose stock is a count of bottles: a drink (not `food` or
 * `supply`) whose unit is a bottle, or none recorded (the ledger's own
 * default, 20260903171000). Grams, millilitres, each, packs, cases and kegs
 * are not bottles.
 */
export function countsAsBottles(row: { kind?: string | null; uom?: string | null }): boolean {
  const kind = (row.kind ?? "").toLowerCase();
  if (kind === "food" || kind === "supply") return false;
  const uom = (row.uom ?? "").toLowerCase();
  return uom === "" || uom === "bottle";
}

/** The bottles on hand: stock in any other unit is never added in. */
export function sumBottles(
  rows: Array<{ kind?: string | null; uom?: string | null; stock_live?: number | null }> | null | undefined,
): number {
  return (rows ?? [])
    .filter(countsAsBottles)
    .reduce((sum, row) => sum + (row.stock_live || 0), 0);
}

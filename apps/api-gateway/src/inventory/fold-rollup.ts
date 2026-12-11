/**
 * One rollup row per good. A good whose lots carry two master-wine ids (the
 * research link set one after the first lots were booked) has two rows in
 * `inventory_lot_rollup`; quantities add, the WAC is weighted by the bottles it
 * averages (`wac_qty`), and a good is invoiced if any group is.
 */
export function foldRollupByGood(
  rows: Array<Record<string, any>>,
): Map<string, Record<string, any>> {
  const groups = new Map<string, Array<Record<string, any>>>();
  for (const r of rows) {
    const g = groups.get(r.inventory_id);
    if (g) g.push(r);
    else groups.set(r.inventory_id, [r]);
  }
  const out = new Map<string, Record<string, any>>();
  for (const [id, g] of groups) {
    if (g.length === 1) {
      out.set(id, g[0]);
      continue;
    }
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const sum = (k: string) => g.reduce((t, r) => t + num(r[k]), 0);
    let costed = 0;
    let weighted = 0;
    for (const r of g) {
      if (r.wac == null) continue;
      const q = r.wac_qty != null ? num(r.wac_qty) : num(r.live_qty);
      costed += q;
      weighted += q * num(r.wac);
    }
    out.set(id, {
      ...g[0],
      live_qty: sum("live_qty"),
      shadow_qty: sum("shadow_qty"),
      open_ml: sum("open_ml"),
      wac_qty: sum("wac_qty"),
      wac: costed > 0 ? Math.round((weighted / costed) * 100) / 100 : null,
      has_invoice_cost: g.some((r) => r.has_invoice_cost === true),
      // Groups can share a place; the largest count is the honest floor.
      live_location_count: Math.max(...g.map((r) => num(r.live_location_count))),
    });
  }
  return out;
}

/**
 * Test-only stand-in for PostgREST's row cap (reports lane r3): never more
 * than 1,000 rows a response, an exact count when one is asked for, and the
 * filters a reader hands it. `failOn(table, n)` fails the n-th request to a
 * table, so a reader can be shown refusing on a later page.
 */
export type CappedRow = Record<string, any>;

/**
 * PostgREST's `or=(a.op.v,b.op.v)` filter, as a row predicate: true when any
 * term holds. Readers that file by either of two dates (spend is filed by
 * `delivered_at`, an order by `created_at`) send it; a stand-in that lacks it
 * breaks the reader instead of testing it. Supports eq, neq, gt, gte, lt,
 * lte and is.null, the operators the readers use; any other operator throws,
 * so a new one is added here rather than silently matching nothing.
 */
export function postgrestOr(expr: string): (r: CappedRow) => boolean {
  const terms = expr.split(",").map((t) => {
    const [col, op, ...rest] = t.split(".");
    const v = rest.join(".");
    switch (op) {
      case "eq":
        return (r: CappedRow) => r[col] != null && String(r[col]) === v;
      case "neq":
        return (r: CappedRow) => r[col] != null && String(r[col]) !== v;
      case "gt":
        return (r: CappedRow) => r[col] != null && String(r[col]) > v;
      case "gte":
        return (r: CappedRow) => r[col] != null && String(r[col]) >= v;
      case "lt":
        return (r: CappedRow) => r[col] != null && String(r[col]) < v;
      case "lte":
        return (r: CappedRow) => r[col] != null && String(r[col]) <= v;
      case "is":
        if (v === "null") return (r: CappedRow) => r[col] == null;
        break;
    }
    throw new Error(`postgrestOr: unsupported term "${t}"`);
  });
  return (r) => terms.some((f) => f(r));
}

export function cappedPostgrest(
  tables: Record<string, CappedRow[]>,
  failOn?: (table: string, call: number) => boolean,
  cap = 1000,
) {
  const calls: Record<string, number> = {};
  return {
    calls,
    from(table: string) {
      const filters: ((r: CappedRow) => boolean)[] = [];
      let counted = false;
      let orderBy: string | null = null;
      let limit = Infinity;
      const keep = (f: (r: CappedRow) => boolean) => (filters.push(f), q);
      const q: any = {
        select: (_cols: string, opts?: { count?: string }) => ((counted = opts?.count === "exact"), q),
        eq: (c: string, v: unknown) => keep((r) => r[c] === v),
        in: (c: string, vs: unknown[]) => keep((r) => vs.includes(r[c])),
        gte: (c: string, v: string) => keep((r) => r[c] != null && r[c] >= v),
        lte: (c: string, v: string) => keep((r) => r[c] != null && r[c] <= v),
        gt: (c: string, v: string) => keep((r) => r[c] != null && String(r[c]) > v),
        or: (expr: string) => keep(postgrestOr(expr)),
        maybeSingle: () =>
          Promise.resolve({
            data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r)))[0] ?? null,
            error: null,
          }),
        order: (c: string) => ((orderBy = c), q),
        limit: (n: number) => ((limit = n), q),
        then: (res: any, rej: any) => {
          const n = (calls[table] = (calls[table] ?? 0) + 1);
          if (failOn?.(table, n))
            return Promise.resolve({ data: null, error: { code: "57014", message: "timeout" }, count: null }).then(res, rej);
          const all = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
          if (orderBy) {
            const k = orderBy;
            all.sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : String(a[k]) > String(b[k]) ? 1 : 0));
          }
          return Promise.resolve({
            data: all.slice(0, Math.min(limit, cap)),
            error: null,
            count: counted ? all.length : null,
          }).then(res, rej);
        },
      };
      return q;
    },
  };
}

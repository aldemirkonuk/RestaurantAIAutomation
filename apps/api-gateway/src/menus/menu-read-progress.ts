import type { ReadProgress } from "./parsers/scan-parser.service";

/**
 * r113 menu-g6: what a long background read has done, stored on
 * restaurant_menus.read_progress ({pagesDone, pagesTotal} | null) and said by
 * GET /menu-versions/:id/read while the read goes on.
 *
 * The next value to store, or null when nothing changes. Pages done never go
 * backwards within one count; a new count (a truncate-then-split restart) is
 * a new run and is stored as said. A value that is not whole pages, or says
 * more done than there are, is never stored.
 */
export function nextReadProgress(prev: ReadProgress | null, said: ReadProgress): ReadProgress | null {
  const { pagesDone, pagesTotal } = said;
  if (!Number.isInteger(pagesDone) || !Number.isInteger(pagesTotal) || pagesTotal < 1 || pagesDone < 0) return null;
  const done = Math.min(pagesDone, pagesTotal);
  if (!prev || prev.pagesTotal !== pagesTotal) return { pagesDone: done, pagesTotal };
  return done > prev.pagesDone ? { pagesDone: done, pagesTotal } : null;
}

/** The stored value as the reply says it: whole pages, done within the count, or null. */
export function readProgressOf(raw: unknown): ReadProgress | null {
  const r = raw as { pagesDone?: unknown; pagesTotal?: unknown } | null;
  if (!r || typeof r !== "object") return null;
  const done = r.pagesDone;
  const total = r.pagesTotal;
  if (typeof done !== "number" || typeof total !== "number" || !Number.isInteger(done) || !Number.isInteger(total)) return null;
  if (total < 1 || done < 0 || done > total) return null;
  return { pagesDone: done, pagesTotal: total };
}

type Db = { from: (table: string) => any };

/**
 * A sink for one read: it keeps the last value it stored and writes only a
 * change, onto a row still reading, in order (one write at a time, so a slow
 * write is never overtaken by an older one). A failed write is logged, never
 * thrown: progress never stops a read.
 */
export function readProgressWriter(
  sb: Db,
  menuId: string,
  restaurantId: string,
  log: { warn: (m: string) => void },
): { say: (p: ReadProgress) => void; settled: () => Promise<void> } {
  let prev: ReadProgress | null = null;
  let chain: Promise<void> = Promise.resolve();
  return {
    say(p) {
      const next = nextReadProgress(prev, p);
      if (!next) return;
      prev = next;
      chain = chain.then(async () => {
        try {
          const { error } = await sb
            .from("restaurant_menus")
            .update({ read_progress: next })
            .eq("id", menuId)
            .eq("restaurant_id", restaurantId)
            .eq("read_state", "reading");
          if (error) log.warn(`menu ${menuId}: read progress not stored: ${error.message}`);
        } catch (e) {
          log.warn(`menu ${menuId}: read progress not stored: ${(e as Error)?.message ?? e}`);
        }
      });
    },
    settled: () => chain,
  };
}

import { CalendarDayNotesService } from "./calendar-day-notes.service";
import { DatabaseService } from "../database/database.service";
import { WholeReadError } from "../common/read-whole-window";

/**
 * listForRange reads the day book WHOLE (ADR 0292). It was an unranged
 * select, so PostgREST's 1,000-row cap cut it without a word, and the /reports
 * till asks for up to 365 days of notes (MAX_RANGE_DAYS 400).
 *
 * The fake below behaves like PostgREST: it never answers more than 1,000
 * rows, honours `order("id")`, `gt("id", cursor)` and `limit(n)`, and counts
 * what is left past the cursor.
 */

interface Row {
  id: string;
  business_date: string;
  doc_type: string;
  event_title: string | null;
  body: string;
  author_name: string;
  created_at: string;
}

const MAX_ROWS = 1000;

function noteRows(n: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    // Ids run against the day order, so a result left in id order is caught.
    const day = String(1 + (i % 28)).padStart(2, "0");
    rows.push({
      id: `n-${String(n - i).padStart(5, "0")}`,
      business_date: `2026-09-${day}`,
      doc_type: "meeting_memo",
      event_title: null,
      body: `note ${i}`,
      author_name: "Ayla",
      created_at: `2026-09-${day}T10:${String(i % 60).padStart(2, "0")}:00Z`,
    });
  }
  return rows;
}

function makeService(
  table: Row[],
  opts: { failOnPage?: number; capture?: (f: string[]) => void } = {},
) {
  let pageNo = 0;
  const from = (name: string) => {
    if (name !== "calendar_day_notes") throw new Error(`unexpected ${name}`);
    return {
      select: (_cols: string, options?: { count?: string }) => {
        const filters: string[] = [];
        let rows = table.slice();
        let ordered = false;
        let cursor: string | null = null;
        const q = {
          eq: (c: string, v: string) => {
            filters.push(`eq ${c} ${v}`);
            return q;
          },
          gte: (c: string, v: string) => {
            filters.push(`gte ${c} ${v}`);
            rows = rows.filter((r) => (r as any)[c] >= v);
            return q;
          },
          lte: (c: string, v: string) => {
            filters.push(`lte ${c} ${v}`);
            rows = rows.filter((r) => (r as any)[c] <= v);
            return q;
          },
          order: (c: string) => {
            if (c === "id") ordered = true;
            return q;
          },
          gt: (_c: string, v: string) => {
            cursor = v;
            return q;
          },
          limit: async (n: number) => {
            opts.capture?.(filters);
            pageNo += 1;
            if (opts.failOnPage === pageNo) {
              return { data: null, error: { message: "socket hang up" }, count: null };
            }
            let left = rows;
            if (ordered) left = left.slice().sort((a, b) => a.id.localeCompare(b.id));
            if (cursor !== null) left = left.filter((r) => r.id > cursor!);
            return {
              data: left.slice(0, Math.min(n, MAX_ROWS)),
              error: null,
              count: options?.count === "exact" ? left.length : null,
            };
          },
        };
        return q;
      },
    };
  };
  return new CalendarDayNotesService({
    supabase: { from },
  } as unknown as DatabaseService);
}

describe("CalendarDayNotesService.listForRange reads the window whole", () => {
  it("returns all 1,001 notes, not the first 1,000", async () => {
    const svc = makeService(noteRows(1001));
    const notes = await svc.listForRange("r-1", "2026-09-01", "2026-09-30");
    expect(notes).toHaveLength(1001);
    expect(new Set(notes.map((n) => n.id)).size).toBe(1001);
  });

  it("hands the notes back in day order, then by when they were written", async () => {
    const svc = makeService(noteRows(1001));
    const notes = await svc.listForRange("r-1", "2026-09-01", "2026-09-30");
    const keys = notes.map((n) => `${n.businessDate} ${n.createdAt}`);
    expect(keys).toEqual(keys.slice().sort());
    expect(notes[0].businessDate).toBe("2026-09-01");
    expect(notes[notes.length - 1].businessDate).toBe("2026-09-28");
  });

  it("keeps every page on the caller's house and range", async () => {
    const seen: string[][] = [];
    const svc = makeService(noteRows(1001), { capture: (f) => seen.push(f) });
    await svc.listForRange("r-1", "2026-09-01", "2026-09-30");
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (const f of seen) {
      expect(f).toEqual([
        "eq restaurant_id r-1",
        "gte business_date 2026-09-01",
        "lte business_date 2026-09-30",
      ]);
    }
  });

  it("refuses with a 503 rather than return the first page when a later page fails", async () => {
    const svc = makeService(noteRows(1001), { failOnPage: 2 });
    await expect(
      svc.listForRange("r-1", "2026-09-01", "2026-09-30"),
    ).rejects.toBeInstanceOf(WholeReadError);
  });
});

/**
 * r114 onboarding-r114-g1: "Is my till sending?" counts every check, not the
 * first 1000 rows.
 *
 * getStatus read every 30-day pos_checks row and counted them in Node, under
 * PostgREST's max_rows = 1000 (supabase/config.toml:18). A house past ~33
 * checks a day read totalChecks 1000 and a `latest` taken from whichever 1000
 * rows came back. The stub caps a row read at 1000 the same way (rowCap) while
 * an exact count still counts every match, so the old code fails here.
 */
import { PosHubService } from "./pos-hub.service";
import { asDatabaseService, makeStubDb } from "../team/testing/supabase-stub";

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function house(rows: any[]) {
  const db = makeStubDb({ pos_checks: rows });
  db.rowCap = { pos_checks: 1000 };
  return { db, service: new PosHubService(asDatabaseService(db)) };
}

describe("pos-hub status counts past the 1000-row cap", () => {
  it("[REVERT-FAILS] 1500 checks read 1500, and latest is the newest of all of them", async () => {
    const rows: any[] = [];
    // Oldest first, so the first 1000 rows a capped read returns hold none of
    // the newest checks.
    for (let i = 1500; i >= 1; i--) {
      rows.push({
        id: `c${i}`,
        restaurant_id: HOUSE,
        source: i <= 200 ? "generic_webhook" : "csv_import",
        opened_at: minutesAgo(i * 10),
        closed_at: i % 100 === 0 ? null : minutesAgo(i * 10 - 5),
      });
    }
    rows.push({ id: "x", restaurant_id: OTHER, source: "generic_webhook", opened_at: minutesAgo(1), closed_at: null });
    const { service } = house(rows);

    const status = await service.getStatus(HOUSE);

    expect(status.unavailable).toBe(false);
    expect(status.totalChecks).toBe(1500);
    const bySource = Object.fromEntries((status.sources ?? []).map((s) => [s.source, s]));
    expect(bySource.generic_webhook).toMatchObject({ checks: 200, open: 2 });
    expect(bySource.generic_webhook.latest).toBe(rows.find((r) => r.id === "c1").opened_at);
    expect(bySource.csv_import).toMatchObject({ checks: 1300, open: 13 });
    expect(bySource.csv_import.latest).toBe(rows.find((r) => r.id === "c201").opened_at);
    // The newest source is walked first.
    expect(status.sources?.map((s) => s.source)).toEqual(["generic_webhook", "csv_import"]);
  });

  it("a house with no checks reads a measured zero, not unavailable", async () => {
    const { service } = house([]);
    const status = await service.getStatus(HOUSE);
    expect(status).toMatchObject({ unavailable: false, totalChecks: 0, sources: [] });
  });

  it("a failed read says unavailable rather than 0 checks", async () => {
    const db = makeStubDb({ pos_checks: [] }, { "pos_checks:select": { message: "boom" } });
    const status = await new PosHubService(asDatabaseService(db)).getStatus(HOUSE);
    expect(status).toMatchObject({ unavailable: true, totalChecks: null, sources: null });
  });
});

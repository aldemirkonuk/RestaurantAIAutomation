import { createClient } from "@supabase/supabase-js";
import { BadRequestException } from "@nestjs/common";
import { FakeDb } from "../notifications/producers/testing/fake-db";
import { WineSubmissionsService } from "./wine-submissions.service";
import { WinesController } from "./wines.controller";
import { WinesService } from "./wines.service";
import { WINE_SEARCH_DEFAULT_LIMIT } from "./dto/wines.dto";

const HOUSE = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
const OTHER = "7f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";

/** A real client whose requests are recorded and answered with no rows. */
function recording() {
  const urls: URL[] = [];
  const client = createClient("http://db.test", "key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (async (input: unknown) => {
        urls.push(new URL(String(input)));
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      }) as unknown as typeof fetch,
    },
  });
  return { service: new WinesService({ getClient: () => client } as any), urls };
}

describe("GET /wines answers a page", () => {
  it("serves the default page when the caller names no size", async () => {
    const t = recording();
    await t.service.searchWines({ search: "Margaux" });
    expect(t.urls[0].searchParams.get("limit")).toBe(String(WINE_SEARCH_DEFAULT_LIMIT));
  });

  it("honours an offset that comes without a limit", async () => {
    const t = recording();
    await t.service.searchWines({ offset: 100 });
    expect(t.urls[0].searchParams.get("offset")).toBe("100");
    expect(t.urls[0].searchParams.get("limit")).toBe(String(WINE_SEARCH_DEFAULT_LIMIT));
  });

  it("does not cut a list of ids", async () => {
    const t = recording();
    await t.service.searchWines({ ids: [HOUSE, OTHER].join(",") });
    expect(t.urls[0].searchParams.get("limit")).toBeNull();
  });

  it("puts wines with no price last when the dearest come first", async () => {
    const t = recording();
    await t.service.searchWines({ sortBy: "price", sortOrder: "desc" });
    expect(t.urls[0].searchParams.get("order")).toBe("price_reference.desc.nullslast,id.asc");
  });
});

describe("the library's filter lists", () => {
  function build(rows: Record<string, unknown>[]) {
    const db = new FakeDb();
    db.maxRows = 1000;
    db.tables.master_wine_library = rows;
    // The fake counts one page; PostgREST counts the whole match. No count makes
    // the reader page until a short page, which is what these rows exercise.
    const from = db.from.bind(db);
    (db as any).from = (table: string) => {
      const q = from(table) as any;
      const run = q.run.bind(q);
      q.run = async (single: boolean) => ({ ...(await run(single)), count: undefined });
      return q;
    };
    return new WinesService({ getClient: () => db } as any);
  }
  const row = (i: number, more: Record<string, unknown> = {}) => ({
    id: `w-${String(i).padStart(5, "0")}`,
    primary_type: "red",
    region: "Bordeaux",
    country: "France",
    provisional_for_restaurant_id: null,
    ...more,
  });

  it("include a value first seen past the 1,000th title", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => row(i));
    rows[1100] = row(1100, { primary_type: "orange", region: "Kakheti", country: "Georgia" });
    const service = build(rows);
    await expect(service.getWineCategories(HOUSE)).resolves.toEqual(["orange", "red"]);
    await expect(service.getWineRegions({}, HOUSE)).resolves.toEqual(["Bordeaux", "Kakheti"]);
    await expect(service.getWineCountries(HOUSE)).resolves.toEqual(["France", "Georgia"]);
  });

  it("leave out another house's own wine and keep this house's", async () => {
    const service = build([
      row(1),
      row(2, { region: "Ours", provisional_for_restaurant_id: HOUSE }),
      row(3, { region: "Theirs", provisional_for_restaurant_id: OTHER }),
    ]);
    await expect(service.getWineRegions({}, HOUSE)).resolves.toEqual(["Bordeaux", "Ours"]);
  });
});

describe("GET /wines/submissions/list", () => {
  function build() {
    const db = new FakeDb();
    db.tables.master_wine_library_submissions = [
      { id: "s-ours", restaurant_id: HOUSE, status: "pending", payload: { name: "A" } },
      { id: "s-theirs", restaurant_id: OTHER, status: "pending", payload: { name: "B" } },
    ];
    const submissions = new WineSubmissionsService({ supabase: db, getClient: () => db } as any);
    return new WinesController({} as any, submissions, {} as any);
  }

  it("lists only the caller's house's submissions", async () => {
    const out = await build().listSubmissions({}, { userId: "u", restaurantId: HOUSE });
    expect(out.map((s: { id: string }) => s.id)).toEqual(["s-ours"]);
  });

  it("refuses a session with no house instead of listing every house", async () => {
    await expect(
      build().listSubmissions({}, { userId: "u", restaurantId: undefined as any }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

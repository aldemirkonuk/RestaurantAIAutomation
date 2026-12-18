import { ServiceUnavailableException } from "@nestjs/common";
import { WinesService } from "./wines.service";
import { WinesController } from "./wines.controller";

/**
 * GET /wines/count (p16-s3): the cellar overview shows one figure, "Titles in
 * the book", and read 500 wine rows (318 KB) for it. The count is a head read
 * with an exact count: no rows come back, and a failed read is a 503, never 0.
 */
function build(result: { count: number | null; error: { message: string; code?: string } | null }) {
  const or = jest.fn().mockResolvedValue(result);
  const select = jest.fn().mockReturnValue({ or });
  const from = jest.fn().mockReturnValue({ select });
  const dbService = { getClient: () => ({ from }) } as any;
  const service = new (WinesService as any)(dbService) as WinesService;
  return { service, from, select, or };
}

const HOUSE = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";

describe("GET /wines/count", () => {
  it("asks the library for an exact head count and returns the total, with no rows read", async () => {
    const t = build({ count: 1234, error: null });
    await expect(t.service.countWines()).resolves.toEqual({ total: 1234 });
    expect(t.from).toHaveBeenCalledWith("master_wine_library");
    expect(t.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
  });

  it("counts only what the house may see: shared titles and its own provisional ones (ADR 0130)", async () => {
    const t = build({ count: 7, error: null });
    await expect(t.service.countWines(HOUSE)).resolves.toEqual({ total: 7 });
    expect(t.or).toHaveBeenCalledWith(
      `provisional_for_restaurant_id.is.null,provisional_for_restaurant_id.eq.${HOUSE}`,
    );
  });

  it("with no house, counts the shared catalogue only", async () => {
    const t = build({ count: 3, error: null });
    await t.service.countWines();
    expect(t.or).toHaveBeenCalledWith("provisional_for_restaurant_id.is.null");
  });

  it("a failed read is a 503, not a zero", async () => {
    const t = build({ count: null, error: { message: "boom", code: "XX000" } });
    await expect(t.service.countWines()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("a read that answers with no count is a 503, not a zero", async () => {
    const t = build({ count: null, error: null });
    await expect(t.service.countWines()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("the route is declared before GET /wines/:wineId, so 'count' is not read as a wine id", () => {
    const proto = WinesController.prototype as any;
    const names = Object.getOwnPropertyNames(proto);
    expect(names.indexOf("countWines")).toBeGreaterThan(-1);
    expect(names.indexOf("countWines")).toBeLessThan(names.indexOf("getById"));
  });
});

/**
 * `GET /inventory/:restaurantId/item/:id` answers a missing or malformed id in
 * words, never a 500 (B4 merge-train verify, 2026-12-05).
 *
 * Measured on the local stack before the fix: a random uuid gave 500 "Cannot
 * coerce the result to a single JSON object" (`.single()` over zero rows), and
 * "not-a-uuid" gave 500 "invalid input syntax for type uuid". Tests marked
 * [REVERT-FAILS] fail against that code.
 */
import { HttpException } from "@nestjs/common";
import { InventoryService } from "./inventory.service";

const HOUSE = "10ca1c4e-0000-4000-8000-000000000001";
const ITEM = "0b0b0b0b-0000-4000-8000-000000000001";

function serviceOver(answer: { data: unknown; error: unknown }) {
  const reads: Array<Array<[string, unknown]>> = [];
  const from = () => {
    const filters: Array<[string, unknown]> = [];
    reads.push(filters);
    const b: any = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push([c, v]), b),
      maybeSingle: () => Promise.resolve(answer),
      single: () =>
        Promise.resolve(
          answer.data ? answer : { data: null, error: { message: "Cannot coerce the result to a single JSON object" } },
        ),
    };
    return b;
  };
  const svc = new InventoryService({ getClient: () => ({ from }) } as any);
  return { svc, reads };
}

async function statusOf(p: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await p;
    return { status: 200, message: "" };
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), message: String(e.message) };
    throw e;
  }
}

describe("one inventory item, read by id", () => {
  it("[REVERT-FAILS] an id that is not a uuid is a 400 in words, and nothing is read", async () => {
    const { svc, reads } = serviceOver({ data: null, error: null });
    const res = await statusOf(svc.getInventoryItem(HOUSE, "not-a-uuid"));
    expect(res.status).toBe(400);
    expect(res.message).toMatch(/is not an item id/);
    expect(reads).toEqual([]);
  });

  it("[REVERT-FAILS] an id this house does not hold is a 404 in words", async () => {
    const { svc, reads } = serviceOver({ data: null, error: null });
    const res = await statusOf(svc.getInventoryItem(HOUSE, ITEM));
    expect(res.status).toBe(404);
    expect(res.message).toBe("This house holds no item with that id.");
    // Scoped to the caller's house: another house's item is the same 404.
    expect(reads[0]).toEqual([
      ["restaurant_id", HOUSE],
      ["id", ITEM],
    ]);
  });

  it("a failed read is still a 500, and says so", async () => {
    const { svc } = serviceOver({ data: null, error: { message: "connection reset" } });
    const res = await statusOf(svc.getInventoryItem(HOUSE, ITEM));
    expect(res.status).toBe(500);
    expect(res.message).toMatch(/could not be read: connection reset/);
  });
});

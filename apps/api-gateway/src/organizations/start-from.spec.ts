import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { readFileSync } from "fs";
import { resolve } from "path";
import { StartHouseFromService } from "./start-house-from.service";

/**
 * onboarding-r113-4: POST /organizations/locations/:newId/start-from/:sourceId.
 * Who may (owner of the organisation AND owner/manager of the house copied
 * from, both houses in one organisation), and what the copy RPC is asked and
 * answers. The copy itself is executed by
 * supabase/tests/20290407100000_a_new_house_starts_from_another_test.sql.
 */
const ORG = "org-1";
const NEW = "11111111-1111-4111-8111-111111111111";
const SRC = "22222222-2222-4222-8222-222222222222";
const ME = "user-1";
const ANSWER = { goods: 2, menus: 1, menuLines: 2, linesWithoutGood: 1, vendors: 1, pricesCopied: true, pricesLeftUnset: false };

type World = {
  houses?: Array<{ id: string; organization_id: string | null }>;
  housesError?: boolean;
  orgRole?: string | null;
  orgError?: boolean;
  sourceRole?: string | null;
  roleError?: boolean;
  rpcError?: { code?: string; message: string };
};

function serviceIn(w: World) {
  const rpc = jest.fn(async () => (w.rpcError ? { data: null, error: w.rpcError } : { data: ANSWER, error: null }));
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => ((filters[c] = v), q),
      in: async () =>
        w.housesError
          ? { data: null, error: { message: "down" } }
          : { data: w.houses ?? [{ id: NEW, organization_id: ORG }, { id: SRC, organization_id: ORG }], error: null },
      maybeSingle: async () => {
        if (table === "organization_members") {
          if (w.orgError) return { data: null, error: { message: "down" } };
          return { data: w.orgRole === null ? null : { role: w.orgRole ?? "owner" }, error: null };
        }
        if (table === "user_restaurant_access") {
          if (w.roleError) return { data: null, error: { message: "down" } };
          const role = w.sourceRole === undefined ? "manager" : w.sourceRole;
          return { data: filters.restaurant_id === SRC && role ? { role } : null, error: null };
        }
        if (table === "users") return { data: null, error: null };
        throw new Error(`unexpected read of ${table}`);
      },
    };
    return q;
  };
  const service = new StartHouseFromService({ supabase: { from, rpc } } as never);
  return { service, rpc };
}

describe("a new house starts from another: who may", () => {
  it("an organisation owner who manages the source house: the copy runs, as them", async () => {
    const { service, rpc } = serviceIn({});
    await expect(service.start(ME, NEW, SRC)).resolves.toEqual(ANSWER);
    expect(rpc).toHaveBeenCalledWith("start_house_from", { p_target: NEW, p_source: SRC, p_actor: ME });
  });

  it("the source house's owner may too", async () => {
    const { service } = serviceIn({ sourceRole: "Owner" });
    await expect(service.start(ME, NEW, SRC)).resolves.toEqual(ANSWER);
  });

  it.each([
    ["a manager (not owner) of the organisation", { orgRole: "manager" }],
    ["no organisation row", { orgRole: null }],
    ["staff at the source house", { sourceRole: "staff" }],
    ["no role at the source house", { sourceRole: null }],
    ["two houses of different organisations", { houses: [{ id: NEW, organization_id: ORG }, { id: SRC, organization_id: "org-2" }] }],
    ["a new house with no organisation", { houses: [{ id: NEW, organization_id: null }, { id: SRC, organization_id: null }] }],
  ])("403 for %s, and nothing is copied", async (_label, w) => {
    const { service, rpc } = serviceIn(w as World);
    await expect(service.start(ME, NEW, SRC)).rejects.toBeInstanceOf(ForbiddenException);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("404 when a house is not there; 400 for a house starting from itself", async () => {
    const missing = serviceIn({ houses: [{ id: NEW, organization_id: ORG }] });
    await expect(missing.service.start(ME, NEW, SRC)).rejects.toBeInstanceOf(NotFoundException);
    const self = serviceIn({});
    await expect(self.service.start(ME, NEW, NEW)).rejects.toBeInstanceOf(BadRequestException);
    expect(missing.rpc).not.toHaveBeenCalled();
    expect(self.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["the houses", { housesError: true }],
    ["the organisation role", { orgError: true }],
    ["the source role", { roleError: true }],
  ])("a failed read of %s is a 503, never a 403", async (_label, w) => {
    const { service, rpc } = serviceIn(w as World);
    await expect(service.start(ME, NEW, SRC)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("a new house starts from another: what the copy answers", () => {
  it("409 when the new house already has goods or a menu (P0409)", async () => {
    const { service } = serviceIn({ rpcError: { code: "P0409", message: "x" } });
    await expect(service.start(ME, NEW, SRC)).rejects.toBeInstanceOf(ConflictException);
  });

  it("any other failure is a 503 that says nothing was copied", async () => {
    const { service } = serviceIn({ rpcError: { code: "XX000", message: "boom" } });
    await expect(service.start(ME, NEW, SRC)).rejects.toThrow(/Nothing was copied/);
  });
});

describe("the copy RPC (static read of its migration)", () => {
  const sql = readFileSync(
    resolve(__dirname, "../../../../supabase/migrations/20290407100000_a_new_house_starts_from_another.sql"),
    "utf8",
  );
  it("never copies stock, lots, counts, orders or a par", () => {
    expect(sql).not.toMatch(/INSERT INTO public\.(inventory_lots|inventory_transactions|procurement_orders|user_restaurant_access)/);
    expect(sql).toMatch(/0, 0, rec\.threshold_max, NULL, true/);
  });
  it("prices only in the same money; a line's good is the new copy or NULL", () => {
    expect(sql).toMatch(/CASE WHEN same_money THEN rec\.bottle_price END/);
    expect(sql).toMatch(/ELSE \(goods_map ->> rec\.inventory_item_id::text\)::uuid END/);
  });
  it("is the service role's only", () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.start_house_from\(uuid, uuid, uuid\) FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.start_house_from\(uuid, uuid, uuid\) TO service_role;/);
  });
});

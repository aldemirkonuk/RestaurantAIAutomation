import { VendorCatalogueService } from "./vendor-catalogue.service";

function make(answer: { data?: unknown; error?: { message: string } | null; count?: number }) {
  const or: string[] = [];
  const q: any = {
    select: () => q,
    eq: () => q,
    order: () => q,
    range: () => q,
    or: (clause: string) => {
      or.push(clause);
      return q;
    },
    maybeSingle: async () => ({ data: null, error: null, ...answer }),
    then: (resolve: any) => resolve({ data: [], error: null, count: 0, ...answer }),
  };
  return { svc: new VendorCatalogueService({ supabase: { from: () => q } } as any), or };
}

describe("VendorCatalogueService", () => {
  it("keeps commas, brackets and quotes of a search inside the searched value", async () => {
    const { svc, or } = make({});
    await svc.search({ q: 'Smith, "Jones" (NY),is_active.eq.false' });
    const value = '"%Smith, \\"Jones\\" (NY),is\\\\_active.eq.false%"';
    expect(or).toEqual([`name.ilike.${value},wine_specialties.ilike.${value}`]);
  });

  it("a failed read by id is a 503; a missing vendor is a 404", async () => {
    await expect(make({ error: { message: "timeout" } }).svc.findById("v1")).rejects.toMatchObject({ status: 503 });
    await expect(make({}).svc.findById("v1")).rejects.toMatchObject({ status: 404 });
  });
});

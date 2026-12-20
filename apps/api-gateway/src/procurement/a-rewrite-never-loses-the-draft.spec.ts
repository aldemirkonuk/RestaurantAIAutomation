import { ProcurementService } from "./procurement.service";

/** Asking for another letter clears the old one first (ADR 0440). */
describe("generateAiReply with regenerate", () => {
  const run = async (drafted: boolean) => {
    const writes: Array<{ status: string; ids?: string[] }> = [];
    const from = (table: string) => {
      let data: any = table === "procurement_orders" ? { id: "o1" } : { id: "c1" };
      const q: any = new Proxy(
        {},
        {
          get: (_t, k) => {
            if (k === "then") return (ok: any) => ok({ data, error: null });
            return (...a: any[]) => {
              if (k === "update") {
                writes.push({ status: a[0].status });
                data = [{ id: "old-draft" }];
              }
              if (k === "in" && a[0] === "id") writes.at(-1)!.ids = a[1];
              return q;
            };
          },
        },
      );
      return q;
    };
    const service = Object.create(ProcurementService.prototype);
    Object.assign(service, {
      databaseService: { supabase: { from } },
      logger: { error: jest.fn(), warn: jest.fn(), log: jest.fn() },
      inboundResponder: { analyzeAndDraftReply: async () => ({ drafted }) },
      loadPersistedAttachmentsForVision: async () => [],
    });
    await service.generateAiReply("r1", "o1", { regenerate: true, instruction: "shorter" });
    return writes;
  };
  it("puts the old draft back, waiting, when no new one came", async () => {
    expect(await run(false)).toEqual([
      { status: "DISCARDED" },
      { status: "PENDING_APPROVAL", ids: ["old-draft"] },
    ]);
  });
  it("leaves it discarded when a new one came", async () => {
    expect(await run(true)).toEqual([{ status: "DISCARDED" }]);
  });
});

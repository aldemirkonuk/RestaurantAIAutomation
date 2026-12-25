import {
  aiProviderReport,
  resetAiProviderState,
} from "../../health/ai-provider-state";
import { ModelClientService } from "./model-client.service";

/** /health/ready says what the provider answered to real calls. */
describe("the shared model client reports whether the key is accepted", () => {
  const realFetch = global.fetch;
  const service = (key?: string) => {
    const query: any = {};
    for (const m of ["select", "eq", "gte", "is", "gt", "order", "limit", "insert"])
      query[m] = () => query;
    query.then = (resolve: any) => resolve({ data: [], error: null });
    return new ModelClientService(
      { get: (k: string) => (k === "ANTHROPIC_API_KEY" ? key : undefined) } as any,
      { supabase: { from: () => query } } as any,
    );
  };
  const answers = (status: number) => {
    global.fetch = (async () => ({
      ok: status < 300,
      status,
      json: async () => ({ content: [{ type: "text", text: "{}" }] }),
      text: async () => "refused",
      headers: { get: () => null },
    })) as any;
  };
  const ask = (s: ModelClientService) =>
    s
      .call({
        body: { model: "claude-haiku-4-5" },
        timeoutMs: 1000,
        nf: { restaurantId: "h", agent: "t", action: "t" },
      } as any)
      .catch(() => null);

  beforeEach(resetAiProviderState);
  afterEach(() => {
    global.fetch = realFetch;
    resetAiProviderState();
  });

  it("goes from refused to accepted when the key is replaced", async () => {
    answers(401);
    await ask(service("bad"));
    expect(aiProviderReport()).toMatchObject({ state: "refused", httpStatus: 401 });
    answers(200);
    await ask(service("good"));
    expect(aiProviderReport().state).toBe("accepted");
  });

  it("says when there is no key at all", async () => {
    await ask(service());
    expect(aiProviderReport().state).toBe("not_configured");
  });
});

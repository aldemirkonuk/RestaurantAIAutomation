import { AskRouteController } from "./ask-route.controller";

const req = (role: string | null) => ({ user: { userId: "u1", restaurantId: "r1", role } }) as any;

describe("the assistant without a model", () => {
  const figures = { answer: jest.fn(async () => ({ status: "read" })) };
  const c = new AskRouteController(figures as any);
  const log = jest.spyOn((c as any).logger, "log").mockImplementation(() => undefined);

  it("decides with the token's role, whatever the body says", () => {
    expect(c.route(req("staff"), { text: "sales last 7 days", role: "owner" } as any)).toMatchObject({ kind: "refused", reason: "role" });
  });

  it("never logs the words of a request it did not know", () => {
    c.route(req("owner"), { text: "my private zorp question" });
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/zorp|private/);
  });

  it("reads figures for the token's house and person", async () => {
    await c.figure(req("owner"), { capability: "figures.sales", params: { days: 7 } });
    expect(figures.answer).toHaveBeenCalledWith({ userId: "u1", restaurantId: "r1", role: "owner" }, "figures.sales", { days: 7 });
  });

  it("lists to each role what that role can ask for", () => {
    const ids = (role: string) => c.capabilities(req(role)).capabilities.map((x) => x.id);
    expect(ids("owner")).toContain("figures.sales");
    expect(ids("staff")).not.toContain("figures.sales");
  });
});

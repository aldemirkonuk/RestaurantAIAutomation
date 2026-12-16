/**
 * What the mailbox door is told about push (mail-r115-7 3/3): off makes no
 * claim and reads nothing; a failed read is "unknown", never "not watched";
 * the weakest watched mailbox speaks (failing, then lapsed); `on` names the
 * latest push. Only this house's watches are read, and only those of accounts
 * still connected to it are counted.
 */
import { HouseInboxPushService } from "./gmail-house-push.service";

const HOUSE = "a0000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-12T12:00:00Z");

function make(flag: string, answer: { data?: unknown; error?: unknown }) {
  const ops: unknown[][] = [];
  const b: any = {};
  for (const op of ["select", "eq"]) {
    b[op] = (...a: unknown[]) => {
      ops.push([op, ...a]);
      return b;
    };
  }
  b.then = (res: (v: unknown) => unknown) => Promise.resolve(answer).then(res);
  const from = jest.fn(() => b);
  const svc = new HouseInboxPushService({ get: () => flag } as any, {} as any, { client: { from } } as any, {} as any);
  return { svc, ops, from };
}

const watch = (o: Record<string, unknown> = {}) => ({
  connection_id: "c1",
  watch_expires_at: "2026-12-15T00:00:00Z",
  last_push_at: "2026-12-12T11:00:00Z",
  push_error: null,
  integration_oauth_connections: { restaurant_id: HOUSE, revoked_at: null },
  ...o,
});

describe("HouseInboxPushService.statusFor", () => {
  it("off: no claim, nothing read", async () => {
    const { svc, from } = make("", { data: [watch()] });
    await expect(svc.statusFor(HOUSE, NOW)).resolves.toEqual({ state: "off", lastPushAt: null, says: null });
    expect(from).not.toHaveBeenCalled();
  });

  it("reads only this house's watches; on names the latest push", async () => {
    const { svc, ops } = make("true", { data: [watch(), watch({ connection_id: "c2", last_push_at: "2026-12-12T11:30:00Z" })] });
    await expect(svc.statusFor(HOUSE, NOW)).resolves.toEqual({ state: "on", lastPushAt: "2026-12-12T11:30:00Z", says: null });
    expect(ops).toContainEqual(["eq", "restaurant_id", HOUSE]);
  });

  it("a failed read is unknown, in words", async () => {
    const { svc } = make("true", { data: null, error: { message: "down" } });
    const s = await svc.statusFor(HOUSE, NOW);
    expect(s.state).toBe("unknown");
    expect(s.says).toMatch(/could not be read.*every 5 minutes/);
  });

  it("no watch yet: not watched", async () => {
    const { svc } = make("true", { data: [] });
    expect((await svc.statusFor(HOUSE, NOW)).state).toBe("not_watched");
  });

  it("a disconnected account, or one moved to another house, is not counted: not on, failing or lapsed", async () => {
    const gone = [{ restaurant_id: HOUSE, revoked_at: "2026-12-12T10:00:00Z" }, { restaurant_id: "b", revoked_at: null }, null];
    for (const integration_oauth_connections of gone) {
      for (const old of [{}, { push_error: "Gmail answered 403." }, { watch_expires_at: "2026-12-11T00:00:00Z" }]) {
        const dead = watch({ connection_id: "c9", last_push_at: "2026-12-12T11:59:00Z", integration_oauth_connections, ...old });
        expect((await make("true", { data: [dead] }).svc.statusFor(HOUSE, NOW)).state).toBe("not_watched");
        await expect(make("true", { data: [dead, watch()] }).svc.statusFor(HOUSE, NOW)).resolves.toEqual({ state: "on", lastPushAt: "2026-12-12T11:00:00Z", says: null });
      }
    }
  });

  it("asks for the account behind each watch", async () => {
    const { svc, ops } = make("true", { data: [] });
    await svc.statusFor(HOUSE, NOW);
    expect(String(ops.find(([o]) => o === "select")?.[1])).toContain("integration_oauth_connections!inner(restaurant_id, revoked_at)");
  });

  it("a failing mailbox speaks before a lapsed one, and before a healthy one", async () => {
    const { svc } = make("true", {
      data: [watch(), watch({ connection_id: "c2", watch_expires_at: "2026-12-11T00:00:00Z" }), watch({ connection_id: "c3", push_error: "Gmail answered 403." })],
    });
    await expect(svc.statusFor(HOUSE, NOW)).resolves.toMatchObject({ state: "failing", says: "Gmail answered 403." });
  });

  it("a lapsed or never-dated watch is lapsed", async () => {
    for (const exp of ["2026-12-11T00:00:00Z", null]) {
      const { svc } = make("true", { data: [watch(), watch({ connection_id: "c2", watch_expires_at: exp })] });
      expect((await svc.statusFor(HOUSE, NOW)).state).toBe("lapsed");
    }
  });
});

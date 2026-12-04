import { BadRequestException } from "@nestjs/common";
import { AuthService } from "./auth.service";
import type { RegisterAccountDto } from "./dto/register-account.dto";

const bcryptHash = jest.fn();
jest.mock("bcrypt", () => ({
  hash: (...args: unknown[]) => bcryptHash(...args),
  compare: jest.fn(),
}));

/**
 * Perf p8-s7. registerAccount asked whether the address was taken and only
 * then started bcrypt. The hash now starts first (it runs on the thread pool
 * while the lookup is on the wire) and the user insert awaits it.
 *
 * This was first written against registerRestaurant. #2065 made that door
 * delegate to createFirstHouse (which already batches its writes and no longer
 * hashes), so the overlap is aimed at the door that still hashes first-hand.
 */
function harness(opts: { taken?: boolean; lookup?: Promise<boolean> } = {}) {
  const events: string[] = [];
  const inserted: Array<Record<string, unknown>> = [];
  const insert = (row: Record<string, unknown>) => {
    events.push("insert:users");
    inserted.push(row);
    const c: any = {
      select: () => c,
      single: async () => ({
        data: { user_id: "user-1", email: "o@x.com", role: "owner" },
        error: null,
      }),
    };
    return c;
  };
  const supabase = { from: () => ({ insert }) };
  const svc = new AuthService(
    { sign: () => "tok", signAsync: async () => "tok" } as any,
    { get: () => undefined } as any,
    { supabase } as any,
    {
      isBlacklisted: async () => false,
      blacklist: async () => undefined,
    } as any,
    { sendOnboardingEmail: async () => undefined } as any,
  );
  (svc as any).generateTokens = jest
    .fn()
    .mockResolvedValue({ accessToken: "a", refreshToken: "r" });
  (svc as any).queueEmailVerification = jest.fn().mockResolvedValue(undefined);
  (svc as any).emailAlreadyRegistered = jest.fn(async () => {
    events.push("lookup:start");
    const answer = opts.lookup ? await opts.lookup : (opts.taken ?? false);
    events.push("lookup:end");
    return answer;
  });
  return { svc, events, inserted };
}

const DTO = {
  name: "Aldemir",
  email: "O@x.com",
  password: "a-long-enough-password",
} as RegisterAccountDto;

describe("registerAccount — the hash and the address lookup overlap", () => {
  beforeEach(() => {
    bcryptHash.mockReset();
  });

  it("starts the hash before the address lookup answers", async () => {
    let release: (v: boolean) => void = () => undefined;
    const { svc, events } = harness({
      lookup: new Promise<boolean>((r) => (release = r)),
    });
    bcryptHash.mockImplementation(async () => {
      events.push("hash");
      return "hashed";
    });
    const pending = svc.registerAccount(DTO);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(events).toContain("hash");
    expect(events).not.toContain("lookup:end");
    release(false);
    await pending;
    expect(events.indexOf("hash")).toBeLessThan(events.indexOf("lookup:end"));
  });

  it("writes the user with that hash, after the lookup said the address is free", async () => {
    const { svc, events, inserted } = harness();
    bcryptHash.mockResolvedValue("hashed");
    await svc.registerAccount(DTO);
    expect(inserted[0]).toMatchObject({
      email: "o@x.com",
      password_hash: "hashed",
    });
    expect(events.indexOf("lookup:end")).toBeLessThan(
      events.indexOf("insert:users"),
    );
  });

  it("an address already taken is refused and writes nothing", async () => {
    const { svc, events } = harness({ taken: true });
    bcryptHash.mockResolvedValue("hashed");
    await expect(svc.registerAccount(DTO)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(events).not.toContain("insert:users");
  });

  it("a hash that fails after the address was refused leaves no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const { svc } = harness({ taken: true });
      bcryptHash.mockRejectedValue(new Error("hash failed"));
      await expect(svc.registerAccount(DTO)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await new Promise((r) => setImmediate(r));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("a hash that fails on a free address refuses the sign-up with the hash's error", async () => {
    const { svc, events } = harness();
    bcryptHash.mockRejectedValue(new Error("hash failed"));
    await expect(svc.registerAccount(DTO)).rejects.toThrow("hash failed");
    expect(events).not.toContain("insert:users");
  });
});

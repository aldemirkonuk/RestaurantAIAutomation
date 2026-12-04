import {
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";

// Count real bcrypt compares without changing what they do.
jest.mock("bcrypt", () => {
  const actual = jest.requireActual("bcrypt");
  return { ...actual, compare: jest.fn(actual.compare) };
});
import * as bcrypt from "bcrypt";
import { AuthService } from "./auth.service";
import { AuthController } from "./auth.controller";

/**
 * F-05, AC-02 / P-04, AC-14 (login path). Each case was run against the
 * unmodified service and seen to fail before the change was kept.
 */
const GOOD = "correct horse battery";
const HASH = bcrypt.hashSync(GOOD, 4);
const OWNER = "owner@house.test";

function makeService(opts: { users?: Record<string, any> } = {}) {
  const users = opts.users ?? {
    [OWNER]: { user_id: "u1", email: OWNER, password_hash: HASH, email_verified: true },
  };
  let email = "";
  const chain: any = {
    select: () => chain,
    eq: (_c: string, v: string) => {
      email = v;
      return chain;
    },
    single: () => {
      const row = users[email];
      return Promise.resolve(
        row
          ? { data: row, error: null }
          : { data: null, error: { message: "no rows" } },
      );
    },
  };
  const svc = new AuthService(
    { sign: jest.fn(), verify: jest.fn(), decode: jest.fn() } as any,
    { get: jest.fn().mockReturnValue(undefined) } as any,
    { supabase: { from: () => chain } } as any,
    { blacklistToken: jest.fn() } as any,
    { sendEmail: jest.fn() } as any,
  );
  jest
    .spyOn(svc as any, "signIn")
    .mockResolvedValue({ accessToken: "a", refreshToken: "r" });
  const warn = jest.spyOn((svc as any).logger, "warn").mockImplementation();
  const log = jest.spyOn((svc as any).logger, "log").mockImplementation();
  return { svc, warn, log };
}

function warned(warn: jest.SpyInstance): any[] {
  return warn.mock.calls
    .map((c) => c[0])
    .filter((m) => typeof m === "string" && m.startsWith("{"))
    .map((m) => JSON.parse(m));
}

describe("login: failed sign-ins are logged, structured, without secrets (F-05)", () => {
  beforeEach(() => (bcrypt.compare as jest.Mock).mockClear());

  it("logs a wrong password and an unknown email, each with route, reason, ip and an email fingerprint", async () => {
    const { svc, warn } = makeService();
    await expect(
      svc.login({ email: OWNER, password: "wrong-guess-1" }, { ip: "198.51.100.7" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      svc.login({ email: "nobody@x.test", password: "wrong-guess-2" }, { ip: "198.51.100.7" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const lines = warned(warn);
    expect(lines.map((l) => l.reason)).toEqual(["bad_password", "unknown_email"]);
    for (const l of lines) {
      expect(l).toMatchObject({ event: "auth_failed", route: "login", ip: "198.51.100.7" });
      expect(l.emailFp).toMatch(/^[0-9a-f]{16}$/);
    }
    const everything = JSON.stringify([...warn.mock.calls, ...(svc as any).logger.log.mock.calls]);
    expect(everything).not.toContain("wrong-guess");
    expect(everything).not.toContain("house.test");
    expect(everything).not.toContain("nobody@x.test");
  });

  it("does not write the signed-in person's email to the log on success", async () => {
    const { svc, log } = makeService();
    await svc.login({ email: OWNER, password: GOOD });
    expect(JSON.stringify(log.mock.calls)).not.toContain("house.test");
  });
});

describe("login: progressive per-account backoff, never a lockout (AC-02 / P-04)", () => {
  let now = 1_700_000_000_000;
  beforeEach(() => {
    now = 1_700_000_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  async function miss(svc: AuthService, email = OWNER) {
    await expect(svc.login({ email, password: "nope-nope" })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  }

  it("after a few misses the next attempt waits, even with the right password, with a 429 and Retry-After", async () => {
    const { svc, warn } = makeService();
    for (let i = 0; i < 5; i++) await miss(svc);

    const err: any = await svc.login({ email: OWNER, password: GOOD }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toMatchObject({ retryAfter: 2 });
    expect(warned(warn).pop()).toMatchObject({ route: "login", reason: "backoff" });
  });

  it("a refused attempt does not extend the wait, and the account answers again once it passes (no lockout)", async () => {
    const { svc } = makeService();
    for (let i = 0; i < 5; i++) await miss(svc);
    for (let i = 0; i < 20; i++) {
      await expect(svc.login({ email: OWNER, password: GOOD })).rejects.toBeInstanceOf(HttpException);
    }
    now += 2_001;
    await expect(svc.login({ email: OWNER, password: GOOD })).resolves.toBeDefined();
  });

  it("keys on the normalised email, so case and padding do not buy a fresh budget", async () => {
    const { svc } = makeService();
    const variants = [OWNER, OWNER.toUpperCase(), ` ${OWNER} `, OWNER, OWNER];
    for (const e of variants) {
      await expect(svc.login({ email: e, password: "nope-nope" })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    }
    const err: any = await svc.login({ email: OWNER.toUpperCase(), password: GOOD }).catch((e) => e);
    expect(err.getStatus?.()).toBe(429);
  });

  it("treats an unknown email exactly like a known one, so the wait is not an enumeration oracle", async () => {
    const { svc } = makeService();
    for (let i = 0; i < 5; i++) await miss(svc, "ghost@nowhere.test");
    const err: any = await svc
      .login({ email: "ghost@nowhere.test", password: "x" })
      .catch((e) => e);
    expect(err.getStatus?.()).toBe(429);
    expect(err.getResponse()).toMatchObject({ retryAfter: 2 });
  });

  it("one account's misses never slow another account", async () => {
    const { svc } = makeService({
      users: {
        [OWNER]: { user_id: "u1", email: OWNER, password_hash: HASH, email_verified: true },
        "b@house.test": { user_id: "u2", email: "b@house.test", password_hash: HASH, email_verified: true },
      },
    });
    for (let i = 0; i < 5; i++) await miss(svc);
    await expect(svc.login({ email: OWNER, password: GOOD })).rejects.toBeInstanceOf(HttpException);
    await expect(svc.login({ email: "b@house.test", password: GOOD })).resolves.toBeDefined();
  });

  it("a malformed email field is a refusal, not a crash", async () => {
    const { svc } = makeService();
    await expect(svc.login({ email: undefined as any, password: "x" })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(svc.login({ email: { $ne: "" } as any, password: "x" })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("a failed read is not counted as a wrong guess", async () => {
    const { svc } = makeService();
    jest.spyOn(svc, "validateUser").mockRejectedValue(new ServiceUnavailableException("db"));
    for (let i = 0; i < 8; i++) {
      await expect(svc.login({ email: OWNER, password: GOOD })).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    }
  });
});

describe("login: an unknown email costs the same bcrypt work as a wrong password (AC-14 timing)", () => {
  beforeEach(() => (bcrypt.compare as jest.Mock).mockClear());

  it("runs a compare for an unknown address too", async () => {
    const { svc } = makeService();
    await svc.login({ email: "nobody@x.test", password: "whatever-1" }).catch(() => undefined);
    expect((bcrypt.compare as jest.Mock).mock.calls.length).toBe(1);

    (bcrypt.compare as jest.Mock).mockClear();
    await svc.login({ email: OWNER, password: "whatever-1" }).catch(() => undefined);
    expect((bcrypt.compare as jest.Mock).mock.calls.length).toBe(1);
  });
});

describe("AuthController: failed sign-in and refresh are logged; the email is not (F-05)", () => {
  function controller(service: Partial<AuthService>) {
    const c = new AuthController(service as AuthService);
    const warn = jest.spyOn((c as any).logger, "warn").mockImplementation();
    const log = jest.spyOn((c as any).logger, "log").mockImplementation();
    return { c, warn, log };
  }

  it("hands the caller's address to login and no longer logs the typed email", async () => {
    const login = jest.fn().mockResolvedValue({ accessToken: "a", refreshToken: "r" });
    const { c, log } = controller({ login } as any);
    await c.login(
      { email: OWNER, password: GOOD },
      { headers: { "x-forwarded-for": "198.51.100.7" }, socket: {} } as any,
    );
    expect(login).toHaveBeenCalledWith(
      { email: OWNER, password: GOOD },
      { ip: "198.51.100.7" },
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("house.test");
  });

  it("logs a refused refresh with route, reason and address, and still refuses", async () => {
    const refreshAccessToken = jest
      .fn()
      .mockRejectedValue(new UnauthorizedException("Invalid refresh token"));
    const { c, warn } = controller({ refreshAccessToken } as any);
    await expect(
      c.refresh(
        { refreshToken: "secret.refresh.token" },
        { headers: { "x-forwarded-for": "198.51.100.7" }, socket: {} } as any,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    const line = JSON.parse(warn.mock.calls[0][0] as string);
    expect(line).toMatchObject({
      event: "auth_failed",
      route: "refresh",
      reason: "Invalid refresh token",
      ip: "198.51.100.7",
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret.refresh.token");
  });

  it("does not log a refresh that failed on a read (503) as an auth failure", async () => {
    const refreshAccessToken = jest
      .fn()
      .mockRejectedValue(new ServiceUnavailableException("db"));
    const { c, warn } = controller({ refreshAccessToken } as any);
    await expect(
      c.refresh({ refreshToken: "t" }, { headers: {}, socket: {} } as any),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(warn).not.toHaveBeenCalled();
  });
});

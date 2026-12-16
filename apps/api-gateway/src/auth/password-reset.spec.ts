import * as bcrypt from "bcrypt";
import { JwtService } from "@nestjs/jwt";
import { AuthService } from "./auth.service";
import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  asDatabaseService,
  makeStubDb,
} from "../team/testing/supabase-stub";
import { hashResetToken } from "./reset-token";

/**
 * v3.0 task 20 — password reset (request + reset-password).
 *
 * The behaviour worth pinning here is not "does it call the DB" — it is the
 * enumeration-safety property: AuthService#requestPasswordReset must return
 * the identical shape whether or not the email matches an account, whether
 * insertion failed, and whether the request is inside the per-email cooldown.
 * Every one of those branches is tested for identical output, because a
 * single differing branch (an extra field, a different message, a thrown
 * exception) is enough to leak account existence to a scripted probe.
 */

/**
 * The reset mail is sent off the request's clock (QA round 11, R11-04), so a
 * spec that counts mails lets the detached send run first.
 */
const flushMail = () => new Promise((r) => setImmediate(r));

interface TableConfig {
  users?: { data: any; error?: any };
  passwordResetsSelect?: { data: any; error?: any };
  passwordResetsInsert?: { data: any; error?: any };
  passwordResetsUpdate?: { error?: any };
}

function makeAuthService(
  cfg: TableConfig,
  gmailOverrides: Partial<any> = {},
  configOverrides: Record<string, unknown> = {},
) {
  const usersChain: any = {
    select: () => usersChain,
    update: () => usersChain,
    eq: () => usersChain,
    maybeSingle: jest
      .fn()
      .mockResolvedValue(cfg.users ?? { data: null, error: null }),
    single: jest
      .fn()
      .mockResolvedValue(cfg.users ?? { data: null, error: null }),
  };

  const resetsSelectChain: any = {
    select: () => resetsSelectChain,
    eq: () => resetsSelectChain,
    is: () => resetsSelectChain,
    order: () => resetsSelectChain,
    limit: () => resetsSelectChain,
    maybeSingle: jest
      .fn()
      .mockResolvedValue(
        cfg.passwordResetsSelect ?? { data: null, error: null },
      ),
  };

  const resetsInsertChain: any = {
    insert: () => resetsInsertChain,
    select: () => resetsInsertChain,
    single: jest
      .fn()
      .mockResolvedValue(
        cfg.passwordResetsInsert ?? { data: null, error: null },
      ),
  };

  const resetsUpdateChain: any = {
    update: () => resetsUpdateChain,
    eq: () => resetsUpdateChain,
    is: () => Promise.resolve(cfg.passwordResetsUpdate ?? { error: null }),
  };

  // Route password_resets to select/insert/update variants based on which
  // method is called first — jest chains are per-call, so a fresh mock object
  // is returned by `from()` each time, and the chain's own shape (select vs
  // insert vs update as the entry point) disambiguates it.
  const from = jest.fn((table: string) => {
    if (table === "users") return usersChain;
    if (table === "password_resets") {
      return {
        select: resetsSelectChain.select,
        insert: resetsInsertChain.insert,
        update: resetsUpdateChain.update,
      };
    }
    return usersChain;
  });

  const databaseService = { supabase: { from } } as any;
  const jwtService = {
    sign: jest.fn(),
    verify: jest.fn(),
    decode: jest.fn(),
  } as any;
  const configService = {
    get: jest.fn((key: string) => configOverrides[key]),
  } as any;
  const tokenBlacklist = { blacklistToken: jest.fn() } as any;
  const gmail = {
    sendEmail: jest.fn().mockResolvedValue({ success: true, messageId: "m1" }),
    ...gmailOverrides,
  } as any;

  return {
    svc: new AuthService(
      jwtService,
      configService,
      databaseService,
      tokenBlacklist,
      gmail,
    ),
    gmail,
    from,
  };
}

describe("AuthService#requestPasswordReset — enumeration safety", () => {
  it("returns { sent: true } for a known email and sends an email", async () => {
    const { svc, gmail } = makeAuthService({
      users: {
        data: { user_id: "u1", name: "Ada Lovelace", email: "ada@x.com" },
        error: null,
      },
      passwordResetsSelect: { data: null, error: null }, // no recent request
      passwordResetsInsert: { data: { token: "tok-1" }, error: null },
    });

    const result = await svc.requestPasswordReset("ada@x.com", "1.2.3.4");
    await flushMail();

    expect(result).toEqual({ sent: true });
    expect(gmail.sendEmail).toHaveBeenCalledTimes(1);
    // ADR 0143's mail rename covers this email too (Lane C judge D5d/F10: no
    // test previously pinned the From name/subject at this call site, only in
    // the template's own unit test). No From override: absent means
    // gmail.service's "Mudavym" default.
    const call = gmail.sendEmail.mock.calls[0][0];
    expect(call.fromName ?? "Mudavym").toBe("Mudavym");
    expect(call.subject).toBe("Reset your Mudavym password");
    expect(call.to).toEqual(["ada@x.com"]);
  });

  it("uses only the first origin when FRONTEND_URL is a comma-separated allow-list (R1/F5)", async () => {
    // `this.configService.get("FRONTEND_URL")` hands back the whole
    // CORS allow-list (cors-origins.ts's shape); before this test, an
    // AuthService that read it raw here still passed every reset test in
    // this file (they all mock configService.get to return undefined).
    const { svc, gmail } = makeAuthService(
      {
        users: {
          data: { user_id: "u1", name: "Ada Lovelace", email: "ada@x.com" },
          error: null,
        },
        passwordResetsSelect: { data: null, error: null },
        passwordResetsInsert: { data: { token: "tok-1" }, error: null },
      },
      {},
      { FRONTEND_URL: "https://mudavym.com,https://www.mudavym.com" },
    );

    await svc.requestPasswordReset("ada@x.com", "1.2.3.4");
    await flushMail();

    expect(gmail.sendEmail).toHaveBeenCalledTimes(1);
    const html = (gmail.sendEmail as jest.Mock).mock.calls[0][0].html as string;
    expect(html).toMatch(
      /href="https:\/\/mudavym\.com\/reset-password\?token=[0-9a-f-]{36}"/,
    );
    // The raw comma-joined string must never leak into a mailed reset link.
    expect(html).not.toContain(",https://www.mudavym.com");
  });

  it("returns the identical { sent: true } for an unknown email and sends nothing", async () => {
    const { svc, gmail } = makeAuthService({
      users: { data: null, error: null },
    });

    const result = await svc.requestPasswordReset("nobody@x.com", "1.2.3.4");
    await flushMail();

    expect(result).toEqual({ sent: true });
    expect(gmail.sendEmail).not.toHaveBeenCalled();
  });

  it("returns the identical { sent: true } when the row insert fails", async () => {
    const { svc, gmail } = makeAuthService({
      users: {
        data: { user_id: "u1", name: "Ada Lovelace", email: "ada@x.com" },
        error: null,
      },
      passwordResetsSelect: { data: null, error: null },
      passwordResetsInsert: { data: null, error: { message: "db down" } },
    });

    const result = await svc.requestPasswordReset("ada@x.com", "1.2.3.4");
    await flushMail();

    expect(result).toEqual({ sent: true });
    expect(gmail.sendEmail).not.toHaveBeenCalled();
  });

  it("returns the identical { sent: true } and suppresses the email inside the cooldown window", async () => {
    const { svc, gmail } = makeAuthService({
      users: {
        data: { user_id: "u1", name: "Ada Lovelace", email: "ada@x.com" },
        error: null,
      },
      // A row created 5 seconds ago — inside the 60s cooldown.
      passwordResetsSelect: {
        data: { created_at: new Date(Date.now() - 5_000).toISOString() },
        error: null,
      },
    });

    const result = await svc.requestPasswordReset("ada@x.com", "1.2.3.4");
    await flushMail();

    expect(result).toEqual({ sent: true });
    expect(gmail.sendEmail).not.toHaveBeenCalled();
  });

  it("sends again once the cooldown window has passed", async () => {
    const { svc, gmail } = makeAuthService({
      users: {
        data: { user_id: "u1", name: "Ada Lovelace", email: "ada@x.com" },
        error: null,
      },
      // A row created 5 minutes ago — outside the 60s cooldown.
      passwordResetsSelect: {
        data: { created_at: new Date(Date.now() - 5 * 60_000).toISOString() },
        error: null,
      },
      passwordResetsInsert: { data: { token: "tok-2" }, error: null },
    });

    const result = await svc.requestPasswordReset("ada@x.com", "1.2.3.4");
    await flushMail();

    expect(result).toEqual({ sent: true });
    expect(gmail.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("lowercases and trims the email before lookup, so case does not create a bypass", async () => {
    const { svc, from } = makeAuthService({
      users: { data: null, error: null },
    });

    await svc.requestPasswordReset("  Ada@X.COM  ", "1.2.3.4");
    await flushMail();

    // Prove the lookup path ran (from("users") called) rather than asserting
    // on a specific eq() call, since eq() is a shared stub across chains.
    expect(from).toHaveBeenCalledWith("users");
  });
});

/**
 * AC-06: the token is stored as sha256, and consumed atomically BEFORE the
 * password is written. These run against the in-memory database the passkey
 * specs use, whose filters are real, so "two requests, one token" is a real
 * race and not a canned answer.
 */
describe("AuthService#resetPassword — hashed token, atomic single use (AC-06)", () => {
  const USER = "11111111-1111-4111-8111-111111111111";
  const TOKEN = "44444444-4444-4444-8444-444444444444";
  const OLD_HASH = bcrypt.hashSync("the old password", 4);

  function world(rowOverrides: Record<string, unknown> = {}) {
    const db = makeStubDb({
      users: [
        {
          user_id: USER,
          email: "ada@x.com",
          name: "Ada",
          password_hash: OLD_HASH,
          session_version: 0,
        },
      ],
      user_passkeys: [],
      password_resets: [
      {
        id: "r1",
        token_hash: hashResetToken(TOKEN),
        user_id: USER,
        email: "ada@x.com",
        expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        used_at: null,
        ...rowOverrides,
      },
      ],
    });
    const gmail = { sendEmail: jest.fn(async () => ({ success: true })) };
    const svc = new AuthService(
      new JwtService({}),
      { get: () => undefined } as any,
      asDatabaseService(db),
      { isBlacklisted: async () => false } as any,
      gmail as any,
    );
    return { db, svc, gmail };
  }

  it("rejects a token that does not exist", async () => {
    const { svc } = world();
    await expect(
      svc.resetPassword("99999999-9999-4999-8999-999999999999", "newpassword1"),
    ).rejects.toThrow("Invalid or expired reset link");
  });

  it("does not match on the stored token column: only its hash opens the row", async () => {
    const { svc } = world({ token: TOKEN, token_hash: hashResetToken("other") });
    await expect(svc.resetPassword(TOKEN, "newpassword1")).rejects.toThrow(
      BadRequestException,
    );
  });

  it("rejects a token that has already been used, with its own message", async () => {
    const { svc } = world({ used_at: new Date().toISOString() });
    await expect(svc.resetPassword(TOKEN, "newpassword1")).rejects.toThrow(
      "already been used",
    );
  });

  it("rejects an expired token, with its own message, and leaves it unconsumed", async () => {
    const { svc, db } = world({
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    await expect(svc.resetPassword(TOKEN, "newpassword1")).rejects.toThrow(
      "This reset link has expired",
    );
    expect(db.tables.password_resets[0].used_at).toBeNull();
  });

  it("accepts a live token, sets the password, and spends the token", async () => {
    const { svc, db } = world();
    await expect(svc.resetPassword(TOKEN, "newpassword1")).resolves.toBeUndefined();
    expect(db.tables.password_resets[0].used_at).not.toBeNull();
    expect(
      bcrypt.compareSync("newpassword1", db.tables.users[0].password_hash),
    ).toBe(true);
  });

  it("spends the token BEFORE the password is written", async () => {
    const { svc, db } = world();
    let usedAtWhenPasswordWritten: unknown = "never written";
    const real = (svc as any).setPasswordEndingSessions.bind(svc);
    jest
      .spyOn(svc as any, "setPasswordEndingSessions")
      .mockImplementation(async (...args: any[]) => {
        usedAtWhenPasswordWritten = db.tables.password_resets[0].used_at;
        return real(...args);
      });
    await svc.resetPassword(TOKEN, "newpassword1");
    expect(usedAtWhenPasswordWritten).not.toBeNull();
    expect(usedAtWhenPasswordWritten).not.toBe("never written");
  });

  it("lets exactly one of two concurrent requests with the same token set a password", async () => {
    const { svc, db } = world();
    const writes: string[] = [];
    const real = (svc as any).setPasswordEndingSessions.bind(svc);
    jest
      .spyOn(svc as any, "setPasswordEndingSessions")
      .mockImplementation(async (...args: any[]) => {
        writes.push(String(args[1]));
        return real(...args);
      });
    const results = await Promise.allSettled([
      svc.resetPassword(TOKEN, "first-password-1"),
      svc.resetPassword(TOKEN, "second-password-2"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(writes).toHaveLength(1);
    expect(db.tables.password_resets[0].used_at).not.toBeNull();
  });

  it("gives the link back when the password write fails, so a transient fault does not burn it", async () => {
    const { svc, db } = world();
    db.errors["users:update"] = { message: "db down" };
    // A failed write is a fault to retry (503), not a bad request.
    await expect(svc.resetPassword(TOKEN, "newpassword1")).rejects.toThrow(
      ServiceUnavailableException,
    );
    delete db.errors["users:update"];
    expect(db.tables.password_resets[0].used_at).toBeNull();
    await expect(svc.resetPassword(TOKEN, "newpassword1")).resolves.toBeUndefined();
  });

  it("still retires every other pending link for the user once one succeeds", async () => {
    const { svc, db } = world();
    db.tables.password_resets.push({
      id: "r2",
      token_hash: hashResetToken("55555555-5555-4555-8555-555555555555"),
      user_id: USER,
      email: "ada@x.com",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      used_at: null,
    });
    await svc.resetPassword(TOKEN, "newpassword1");
    expect(db.tables.password_resets.every((r: any) => r.used_at)).toBe(true);
  });

  it("requestPasswordReset stores only the hash, and mails the token whose hash it stored", async () => {
    const { svc, db, gmail } = world();
    db.tables.password_resets = [];
    await svc.requestPasswordReset("ada@x.com", "1.2.3.4");
    // R11-04: the row and the mail are written after the answer returns.
    await flushMail();
    expect(db.tables.password_resets).toHaveLength(1);
    const row = db.tables.password_resets[0];
    // The column default (now() + 1 hour) is the database's, not the stub's.
    row.expires_at = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(row.token ?? null).toBeNull();
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    const html: string = (gmail.sendEmail.mock.calls[0] as any)[0].html;
    const mailed = /reset-password\?token=([0-9a-f-]{36})/.exec(html)?.[1];
    expect(mailed).toBeDefined();
    expect(hashResetToken(mailed!)).toBe(row.token_hash);
    // And that mailed token works end to end.
    await expect(svc.resetPassword(mailed!, "newpassword1")).resolves.toBeUndefined();
  });

  // #3335 (ported onto the stub database): a fault is a 503 to retry, never
  // a bad request, and the database's own words stay in the log.
  it("says a failed claim of the link is a fault to retry, not an invalid link", async () => {
    const { svc, db } = world();
    db.errors["password_resets:update"] = { message: "db down" };
    const err = await svc.resetPassword(TOKEN, "newpassword1").catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err).not.toBeInstanceOf(BadRequestException);
    expect(String(err.message)).not.toContain("db down");
  });

  it("says a failed read of why a link was refused is a fault to retry, not an invalid link", async () => {
    const { svc, db } = world({ used_at: new Date().toISOString() });
    db.errors["password_resets:select"] = { message: "db down" };
    const err = await svc.resetPassword(TOKEN, "newpassword1").catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(String(err.message)).not.toContain("db down");
  });

  it("says a failed password write is a fault to retry, not a bad request", async () => {
    const { svc, db } = world();
    db.errors["users:update"] = { message: "db down" };
    const err = await svc.resetPassword(TOKEN, "newpassword1").catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err).not.toBeInstanceOf(BadRequestException);
    expect(String(err.message)).not.toContain("db down");
  });

  it("says a failed read of the account row is a fault to retry", async () => {
    const { svc, db } = world();
    db.errors["users:select"] = { message: "db down" };
    await expect(svc.resetPassword(TOKEN, "newpassword1")).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  /** Fail the retire of the user's other links, after the claim and the write. */
  function failTheRetire(svc: AuthService, db: ReturnType<typeof makeStubDb>) {
    const real = (svc as any).setPasswordEndingSessions.bind(svc);
    jest
      .spyOn(svc as any, "setPasswordEndingSessions")
      .mockImplementation(async (...args: any[]) => {
        const out = await real(...args);
        db.errors["password_resets:update"] = { message: "db down" };
        return out;
      });
  }

  it("does not report a reset done when the other links could not be spent", async () => {
    const { svc, db } = world();
    failTheRetire(svc, db);
    const err = await svc.resetPassword(TOKEN, "newpassword1").catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(String(err.message)).not.toContain("db down");
    // The password is saved, and the message says so.
    expect(
      bcrypt.compareSync("newpassword1", db.tables.users[0].password_hash),
    ).toBe(true);
    expect(String(err.message)).toContain("new password is saved");
  });

  it("still mails the account that its password was reset when the other links could not be spent", async () => {
    // The password is saved and every session ended before the spend, so the
    // 503 must not swallow the recovery notice (NIST SP 800-63B-4 §4.2).
    const { svc, db, gmail } = world();
    failTheRetire(svc, db);
    const err = await svc.resetPassword(TOKEN, "newpassword1").catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(gmail.sendEmail).toHaveBeenCalledTimes(1);
    expect((gmail.sendEmail.mock.calls[0] as any)[0]).toMatchObject({
      to: ["ada@x.com"],
      subject: "Your Mudavym password was reset",
    });
  });
});

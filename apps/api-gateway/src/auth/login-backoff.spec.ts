import { LoginBackoff } from "./login-backoff";
import { emailFingerprint, logAuthFailure } from "./auth-failure-log";

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("LoginBackoff", () => {
  it("folds the account so case, padding and zero-width characters do not mint a new one", () => {
    const k = LoginBackoff.key("owner@house.test", { ip: "203.0.113.9" });
    expect(LoginBackoff.key("  Owner@House.TEST ", { ip: "203.0.113.9" })).toBe(k);
    expect(LoginBackoff.key("own\u200Ber@house.test", { ip: "203.0.113.9" })).toBe(k);
    expect(LoginBackoff.key(undefined)).toBeNull();
    expect(LoginBackoff.key({ $ne: "" })).toBeNull();
    expect(LoginBackoff.key("   ")).toBeNull();
    expect(LoginBackoff.key("a".repeat(321))).toBeNull();
  });

  it("never holds the typed email in the key", () => {
    const k = LoginBackoff.key("owner@house.test", { ip: "203.0.113.9" })!;
    expect(k).not.toContain("house.test");
    expect(k).toMatch(/^[0-9a-f]{64}\|addr:203\.0\.113\.9$/);
  });

  it("keys on the source: a known device, else the address (IPv6 as its /64)", () => {
    const email = "owner@house.test";
    const a = LoginBackoff.key(email, { ip: "203.0.113.9" });
    const b = LoginBackoff.key(email, { ip: "198.51.100.20" });
    const dev = LoginBackoff.key(email, {
      ip: "203.0.113.9",
      deviceId: "0123456789abcdef0123456789abcdef",
    });
    expect(new Set([a, b, dev]).size).toBe(3);
    expect(LoginBackoff.key(email, { ip: "2001:db8:1:2::1" })).toBe(
      LoginBackoff.key(email, { ip: "2001:db8:1:2:ffff::9" }),
    );
    expect(LoginBackoff.key(email, {})).toMatch(/\|addr:unknown$/);
  });

  it("one source's misses never put a wait on another source for the same account", () => {
    const c = clock();
    const b = new LoginBackoff({ now: c.now, freeFailures: 0 });
    const guesser = LoginBackoff.key("owner@house.test", { ip: "203.0.113.9" })!;
    const owner = LoginBackoff.key("owner@house.test", { ip: "198.51.100.20" })!;
    for (let i = 0; i < 50; i++) {
      b.recordFailure(guesser);
      c.advance(60_000);
    }
    b.recordFailure(guesser);
    expect(b.retryAfterSeconds(guesser)).toBe(60);
    expect(b.retryAfterSeconds(owner)).toBe(0);
  });

  it("lets the first few misses through with no wait, then doubles up to a cap, and never locks", () => {
    const c = clock();
    const b = new LoginBackoff({ now: c.now });
    const waits: number[] = [];
    for (let i = 0; i < 12; i++) {
      b.recordFailure("a@b.test");
      waits.push(b.retryAfterSeconds("a@b.test"));
      c.advance(waits[i] * 1000); // the guesser waits it out, then misses again
    }
    expect(waits).toEqual([0, 0, 0, 0, 2, 4, 8, 16, 32, 60, 60, 60]);
    // After the wait the account answers again: nothing is locked.
    expect(b.retryAfterSeconds("a@b.test")).toBe(0);
  });

  it("counts down while the clock runs", () => {
    const c = clock();
    const b = new LoginBackoff({ now: c.now, freeFailures: 0 });
    b.recordFailure("a@b.test");
    expect(b.retryAfterSeconds("a@b.test")).toBe(2);
    c.advance(1500);
    expect(b.retryAfterSeconds("a@b.test")).toBe(1);
    c.advance(600);
    expect(b.retryAfterSeconds("a@b.test")).toBe(0);
  });

  it("is per account: one blocked email does not slow another", () => {
    const c = clock();
    const b = new LoginBackoff({ now: c.now, freeFailures: 0 });
    b.recordFailure("a@b.test");
    expect(b.retryAfterSeconds("a@b.test")).toBeGreaterThan(0);
    expect(b.retryAfterSeconds("other@b.test")).toBe(0);
  });

  it("forgets a run of misses after quiet, and a success clears it at once", () => {
    const c = clock();
    const b = new LoginBackoff({ now: c.now, freeFailures: 1 });
    b.recordFailure("a@b.test");
    b.recordFailure("a@b.test");
    expect(b.retryAfterSeconds("a@b.test")).toBe(2);
    b.recordSuccess("a@b.test");
    expect(b.retryAfterSeconds("a@b.test")).toBe(0);

    b.recordFailure("q@b.test");
    c.advance(16 * 60 * 1000);
    b.recordFailure("q@b.test"); // counts as a first miss again
    expect(b.retryAfterSeconds("q@b.test")).toBe(0);
  });

  it("stays bounded under a flood of distinct emails", () => {
    const b = new LoginBackoff({ maxKeys: 50, freeFailures: 0 });
    for (let i = 0; i < 500; i++) b.recordFailure(`u${i}@x.test`);
    expect((b as any).entries.size).toBeLessThanOrEqual(50);
  });
});

describe("auth failure log", () => {
  it("fingerprints the email under a secret and never writes the address", () => {
    const lines: string[] = [];
    logAuthFailure(
      { warn: (m: string) => lines.push(m) },
      { route: "login", reason: "bad_password", ip: "198.51.100.7", email: "Owner@House.test" },
      "server-secret",
    );
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed).toMatchObject({
      event: "auth_failed",
      route: "login",
      reason: "bad_password",
      ip: "198.51.100.7",
    });
    expect(parsed.emailFp).toBe(
      emailFingerprint("owner@house.test", "server-secret"),
    );
    expect(lines[0].toLowerCase()).not.toContain("house.test");
    expect(emailFingerprint("owner@house.test", "other-secret")).not.toBe(
      parsed.emailFp,
    );
  });
});

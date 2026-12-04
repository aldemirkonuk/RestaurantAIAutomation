import { resolveClientIp, EDGE_SECRET_HEADER } from "./client-ip";

/**
 * AC-03 / AC-02 (access-control audit): the limiter used to key on the
 * LEFTMOST x-forwarded-for entry (client-controlled whenever any hop appends)
 * and fell through to x-real-ip (always client-controlled on the direct
 * Railway origin).
 */
function req(
  headers: Record<string, string>,
  remote = "10.0.0.9",
): Parameters<typeof resolveClientIp>[0] {
  return { headers, socket: { remoteAddress: remote } } as any;
}

describe("resolveClientIp", () => {
  it("ignores a spoofed leftmost x-forwarded-for entry and takes the one the nearest proxy appended", () => {
    const ip = resolveClientIp(
      req({ "x-forwarded-for": "203.0.113.99, 198.51.100.7" }),
      undefined,
    );
    expect(ip).toBe("198.51.100.7");
  });

  it("still works when the edge overwrites (single entry)", () => {
    expect(
      resolveClientIp(req({ "x-forwarded-for": "198.51.100.7" }), undefined),
    ).toBe("198.51.100.7");
  });

  it("does not honour x-real-ip or x-vercel-forwarded-for without the edge secret", () => {
    const ip = resolveClientIp(
      req({
        "x-real-ip": "203.0.113.1",
        "x-vercel-forwarded-for": "203.0.113.2",
        "x-forwarded-for": "198.51.100.7",
      }),
      undefined,
    );
    expect(ip).toBe("198.51.100.7");
  });

  it("does not honour them when a secret is configured but the request does not carry it", () => {
    const ip = resolveClientIp(
      req({
        "x-vercel-forwarded-for": "203.0.113.2",
        "x-forwarded-for": "198.51.100.7",
      }),
      "s".repeat(32),
    );
    expect(ip).toBe("198.51.100.7");
  });

  it("does not honour them when the secret is wrong", () => {
    const ip = resolveClientIp(
      req({
        [EDGE_SECRET_HEADER]: "w".repeat(32),
        "x-vercel-forwarded-for": "203.0.113.2",
        "x-forwarded-for": "198.51.100.7",
      }),
      "s".repeat(32),
    );
    expect(ip).toBe("198.51.100.7");
  });

  it("trusts x-vercel-forwarded-for, then x-real-ip, when the edge secret matches", () => {
    const secret = "s".repeat(32);
    expect(
      resolveClientIp(
        req({
          [EDGE_SECRET_HEADER]: secret,
          "x-vercel-forwarded-for": "203.0.113.2",
          "x-real-ip": "203.0.113.3",
          "x-forwarded-for": "198.51.100.7",
        }),
        secret,
      ),
    ).toBe("203.0.113.2");
    expect(
      resolveClientIp(
        req({
          [EDGE_SECRET_HEADER]: secret,
          "x-real-ip": "203.0.113.3",
          "x-forwarded-for": "198.51.100.7",
        }),
        secret,
      ),
    ).toBe("203.0.113.3");
  });

  it("never treats a short secret as configured", () => {
    const ip = resolveClientIp(
      req({
        [EDGE_SECRET_HEADER]: "x",
        "x-vercel-forwarded-for": "203.0.113.2",
        "x-forwarded-for": "198.51.100.7",
      }),
      "x",
    );
    expect(ip).toBe("198.51.100.7");
  });

  it("falls back to the socket address, and to 'unknown', when no header is usable", () => {
    expect(resolveClientIp(req({}, "192.0.2.5"), undefined)).toBe("192.0.2.5");
    expect(
      resolveClientIp(
        req({ "x-forwarded-for": "not-an-ip, garbage" }, "192.0.2.5"),
        undefined,
      ),
    ).toBe("192.0.2.5");
    expect(resolveClientIp({ headers: {} } as any, undefined)).toBe("unknown");
  });

  it("buckets IPv6 on its /64 so rotating the host part does not mint new budgets", () => {
    const a = resolveClientIp(
      req({ "x-forwarded-for": "2001:db8:aaaa:bbbb:1:2:3:4" }),
      undefined,
    );
    const b = resolveClientIp(
      req({ "x-forwarded-for": "2001:db8:aaaa:bbbb::ffff" }),
      undefined,
    );
    const c = resolveClientIp(
      req({ "x-forwarded-for": "2001:db8:aaaa:cccc::1" }),
      undefined,
    );
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("reads an IPv4-mapped IPv6 address as the IPv4 address", () => {
    expect(
      resolveClientIp(req({ "x-forwarded-for": "::ffff:198.51.100.7" })),
    ).toBe("198.51.100.7");
  });
});

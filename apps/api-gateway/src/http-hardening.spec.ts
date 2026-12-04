import { securityHeaders, shouldServeApiDocs } from "./http-hardening";

describe("securityHeaders (P-09)", () => {
  function run() {
    const headers: Record<string, string> = {};
    let called = false;
    securityHeaders()({}, { setHeader: (k, v) => (headers[k] = v) }, () => {
      called = true;
    });
    return { headers, called };
  }

  it("sets nosniff, HSTS, framing and referrer headers and continues", () => {
    const { headers, called } = run();
    expect(called).toBe(true);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(headers["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(headers["Referrer-Policy"]).toBe("no-referrer");
  });

  it("keeps the API loadable cross-site: CORP is cross-origin, not helmet's same-origin", () => {
    expect(run().headers["Cross-Origin-Resource-Policy"]).toBe("cross-origin");
  });

  it("sets no Content-Security-Policy, so route-level CSPs are not clobbered", () => {
    expect(run().headers["Content-Security-Policy"]).toBeUndefined();
  });
});

describe("shouldServeApiDocs (AC-04)", () => {
  it("is off in production", () => {
    expect(shouldServeApiDocs({ NODE_ENV: "production" } as any)).toBe(false);
  });
  it.each(["development", "test", undefined])("is on for NODE_ENV=%s", (e) => {
    expect(shouldServeApiDocs({ NODE_ENV: e } as any)).toBe(true);
  });
});

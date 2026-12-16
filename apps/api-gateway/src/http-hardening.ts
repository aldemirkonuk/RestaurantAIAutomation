/**
 * Response hardening for the public API host, extracted from `main.ts` so it
 * can be tested (P-09, AC-04).
 *
 * The Railway host answers directly, past any Vercel firewall rule, and used
 * to send `x-powered-by: Express` with no HSTS, nosniff or framing header.
 * `helmet` is the usual answer but is not a gateway dependency, so these are
 * the headers its defaults set that matter for a JSON API, written out.
 *
 * Two deliberate departures from helmet's defaults, from the red-team review:
 *  - `Cross-Origin-Resource-Policy: cross-origin`. The SPA is served from
 *    mudavym.com and calls this host cross-site; helmet's `same-origin` would
 *    block any `<img>`/no-cors load of a gateway URL (receipts, exports).
 *  - No `Content-Security-Policy`. Individual routes (report exports) set their
 *    own, and an API-wide one would clobber it.
 */

type HeaderSetter = { setHeader: (name: string, value: string) => void };

export function securityHeaders() {
  return (_req: unknown, res: HeaderSetter, next: () => void): void => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=15552000; includeSubDomains",
    );
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    next();
  };
}

/**
 * Swagger UI and `/api/docs-json` are for local and staging use. In production
 * the UI runs third-party code on the API's origin with `persistAuthorization`
 * (a pasted bearer token persists in localStorage), and the spec lists every
 * admin route (AC-04). The OpenAPI *document* is still built either way:
 * `maybeExportOpenApi` runs off `createDocument`, not off this switch.
 */
export function shouldServeApiDocs(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.NODE_ENV !== "production";
}

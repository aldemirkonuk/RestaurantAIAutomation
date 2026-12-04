import { isIP } from "net";
import { timingSafeEqual } from "crypto";

/**
 * Which address a request came from, for every limiter and every failed-login
 * log line in this gateway (AC-02, AC-03, P-04, F-05).
 *
 * What was wrong. The limiter read the LEFTMOST `x-forwarded-for` entry, then
 * `x-real-ip`. Both belong to the caller whenever any hop appends rather than
 * overwrites, and `x-real-ip` is never ours on the directly reachable Railway
 * origin. The audit proved the edges overwrite today, so this was latent; it
 * becomes a full bypass the day one of them changes.
 *
 * What it does now.
 * 1. If `EDGE_PROXY_SECRET` is configured AND the request carries it in
 *    `x-mudavym-edge-secret`, the request provably came through our own edge
 *    (the Vercel rewrite is configured to inject the header), so the client
 *    address that edge reports (`x-vercel-forwarded-for`, then `x-real-ip`)
 *    is believed. This is what separates one visitor from another: without
 *    it every mudavym.com user shares Vercel's egress address and one
 *    attacker spends everyone's 10-a-minute login budget.
 * 2. Otherwise the RIGHTMOST `x-forwarded-for` entry, the one the proxy
 *    nearest to us appended. Equal to the old value when the edge overwrites,
 *    and not caller-controlled when it appends.
 * 3. Otherwise the socket address.
 *
 * Until the edge secret is set (a Vercel config change this code cannot make)
 * path 2 applies, so behaviour on the Vercel path is unchanged: shared egress.
 *
 * IPv6 addresses are reduced to their /64, because a single customer holds a
 * whole /64 and could otherwise mint a fresh budget per request (P-04).
 */
export const EDGE_SECRET_HEADER = "x-mudavym-edge-secret";

/** A secret shorter than this is treated as not configured. */
const MIN_SECRET_LENGTH = 16;

type RequestLike = {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
  connection?: { remoteAddress?: string };
};

function header(req: RequestLike, name: string): string | undefined {
  const v = req.headers?.[name];
  const s = Array.isArray(v) ? v.join(",") : v;
  return typeof s === "string" && s.trim() ? s : undefined;
}

function expandV6(addr: string): number[] | null {
  const [head, tail] = addr.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined && tail ? tail.split(":") : [];
  if (addr.includes("::") ? h.length + t.length > 7 : h.length !== 8)
    return null;
  const fill = addr.includes("::") ? 8 - h.length - t.length : 0;
  const groups = [...h, ...Array(fill).fill("0"), ...t].map((g) =>
    parseInt(g, 16),
  );
  return groups.length === 8 && groups.every((g) => Number.isFinite(g))
    ? groups
    : null;
}

/** A valid address, canonicalised for bucketing; null when it is not one. */
function canonical(raw: string): string | null {
  let s = raw.trim();
  if (s.startsWith("[") && s.includes("]")) s = s.slice(1, s.indexOf("]"));
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const kind = isIP(s);
  if (kind === 4) return s;
  if (kind !== 6) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  const groups = expandV6(s.toLowerCase());
  if (!groups) return null;
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}

function edgeIsOurs(req: RequestLike, secret: string | undefined): boolean {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return false;
  const presented = header(req, EDGE_SECRET_HEADER);
  if (!presented) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function resolveClientIp(
  req: RequestLike,
  edgeSecret: string | undefined = process.env.EDGE_PROXY_SECRET,
): string {
  if (edgeIsOurs(req, edgeSecret)) {
    for (const name of ["x-vercel-forwarded-for", "x-real-ip"]) {
      const first = header(req, name)?.split(",")[0];
      const ip = first ? canonical(first) : null;
      if (ip) return ip;
    }
  }

  const forwarded = header(req, "x-forwarded-for");
  if (forwarded) {
    const entries = forwarded.split(",");
    for (let i = entries.length - 1; i >= 0; i--) {
      const ip = canonical(entries[i]);
      if (ip) return ip;
      // The nearest proxy's entry is unusable: do not walk left into
      // caller-controlled entries.
      break;
    }
  }

  const socket =
    req.socket?.remoteAddress ?? req.connection?.remoteAddress ?? req.ip;
  return (socket && canonical(socket)) || "unknown";
}

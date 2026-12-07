import { Logger } from "@nestjs/common";
import { gzip } from "zlib";
import { scrubUrl } from "./error-tracking/sentry.service";

/**
 * Gzip for the gateway's JSON answers.
 *
 * Why: `GET /inventory/<house>` is ~760 KB of JSON that gzips to ~19 KB, and
 * the host in front of this one (a Vercel rewrite to Railway) is not known to
 * encode what it proxies. Cold loads of the biggest pages waited on bytes.
 *
 * Rules: only when the caller accepts gzip; never when a Content-Encoding is
 * already set; only JSON/text bodies of at least `MIN_BYTES`; never an event
 * stream; never an upgrade (those do not pass through `res` this way); never
 * a range answer (206, or any Content-Range: the range names bytes of the
 * plain body, so an encoded one would be a different set of bytes); never
 * once the headers are already out. A body we will not touch passes through
 * byte for byte, and the first write decides so a stream is never held back.
 *
 * The encoded body is sent from zlib's callback, after the handler returned.
 * Nothing there may throw: a throw in that callback is an uncaught exception
 * that ends the process. A second write or end from the handler while the
 * body is encoding is logged and dropped (the handler has already ended the
 * answer); headers that went out some other way get the plain body; a failed
 * encode sends the plain body.
 */
export const MIN_BYTES = 1024;

const logger = new Logger("Compression");

type Next = () => void;
interface Req {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}
// Loose on purpose: the Express response, typed only as far as is used here.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Res = any;

const accepts = (req: Req): boolean => {
  const h = req.headers["accept-encoding"];
  const v = Array.isArray(h) ? h.join(",") : h || "";
  return v.split(",").some((p) => {
    const [name, ...params] = p.trim().toLowerCase().split(";");
    if (name !== "gzip" && name !== "*") return false;
    const q = params.map((s) => s.trim()).find((s) => s.startsWith("q="));
    return !q || Number(q.slice(2)) > 0;
  });
};

const compressible = (type: unknown): boolean => {
  const t = String(type || "").toLowerCase();
  if (t.startsWith("text/event-stream")) return false;
  return t.startsWith("application/json") || t.includes("+json") || t.startsWith("text/");
};

const toBuffer = (chunk: any, enc?: any): Buffer =>
  Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof enc === "string" ? (enc as BufferEncoding) : "utf8");

export function compressionMiddleware(req: Req, res: Res, next: Next): void {
  if (req.method === "HEAD" || !accepts(req)) return next();

  const write = res.write.bind(res);
  const end = res.end.bind(res);
  const vary = () => {
    const cur = String(res.getHeader("Vary") || "");
    if (!/accept-encoding/i.test(cur)) res.setHeader("Vary", cur ? `${cur}, Accept-Encoding` : "Accept-Encoding");
  };

  let mode: "undecided" | "pass" | "buffer" = "undecided";
  const chunks: Buffer[] = [];
  const decide = () => {
    if (mode !== "undecided") return;
    const ok =
      !res.headersSent &&
      !res.getHeader("Content-Encoding") &&
      !res.getHeader("Content-Range") &&
      res.statusCode !== 204 &&
      res.statusCode !== 206 &&
      res.statusCode !== 304 &&
      compressible(res.getHeader("Content-Type"));
    mode = ok ? "buffer" : "pass";
    if (ok) vary();
    if (mode === "pass") {
      res.write = write;
      res.end = end;
    }
  };

  res.write = (chunk: any, enc?: any, cb?: any): boolean => {
    decide();
    if (mode === "pass") return write(chunk, enc, cb);
    if (chunk) chunks.push(toBuffer(chunk, enc));
    const done = typeof enc === "function" ? enc : cb;
    if (typeof done === "function") done();
    return true;
  };

  res.end = (chunk?: any, enc?: any, cb?: any): any => {
    decide();
    if (mode === "pass") return end(chunk, enc, cb);
    if (chunk && typeof chunk !== "function") chunks.push(toBuffer(chunk, enc));
    const done = [chunk, enc, cb].find((a) => typeof a === "function");
    const body = Buffer.concat(chunks);
    // The path only, scrubbed as the error tracker scrubs it: a query string
    // can carry a token, and so can a public link's path (/calendar/feed/,
    // /public/menus/, the unsubscribe and invite links).
    const where = () => `${req.method ?? "?"} ${scrubUrl(req.url ?? "?")}`;

    // The answer is ended as far as the handler knows. Until the body goes
    // out, a second write or end is the handler's bug: said, and dropped, so
    // it can neither go out ahead of the body nor make the callback throw.
    res.write = (): boolean => {
      logger.warn(`A write after the answer ended was dropped (${where()})`);
      return false;
    };
    res.end = (): any => {
      logger.warn(`A second end of one answer was dropped (${where()})`);
      return res;
    };

    const send = (zipped: Buffer | null) => {
      res.write = write;
      res.end = end;
      try {
        if (res.writableEnded) {
          logger.warn(`The answer was already ended before its body was sent (${where()})`);
          return;
        }
        if (zipped && !res.headersSent) {
          vary();
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Content-Length", zipped.length);
          const etag = res.getHeader("ETag");
          if (typeof etag === "string" && !etag.startsWith("W/")) res.setHeader("ETag", `W/${etag}`);
          end(zipped, done);
          return;
        }
        // Headers already out (no Content-Encoding among them) or no encoded
        // body: the plain body is the only honest answer.
        if (!res.headersSent) res.setHeader("Content-Length", body.length);
        end(body, done);
      } catch (err) {
        logger.error(`The answer could not be sent (${where()}): ${(err as Error)?.message ?? String(err)}`);
        if (zipped && !res.headersSent && !res.writableEnded) {
          try {
            res.removeHeader("Content-Encoding");
            res.setHeader("Content-Length", body.length);
            end(body, done);
          } catch (again) {
            logger.error(`The plain answer could not be sent either (${where()}): ${(again as Error)?.message ?? String(again)}`);
          }
        }
      }
    };

    if (body.length < MIN_BYTES) {
      send(null);
      return res;
    }
    gzip(body, (err, zipped) => {
      if (err) logger.warn(`gzip failed, the plain body is sent (${where()}): ${err.message}`);
      send(err ? null : zipped);
    });
    return res;
  };

  next();
}

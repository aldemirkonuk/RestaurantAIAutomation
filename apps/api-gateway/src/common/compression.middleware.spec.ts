import * as http from "http";
import { AddressInfo } from "net";
import { gunzipSync } from "zlib";
import { Logger } from "@nestjs/common";
import { compressionMiddleware } from "./compression.middleware";

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

async function call(handler: Handler, acceptEncoding?: string, method = "GET", path = "/") {
  const server = http.createServer((req, res) => compressionMiddleware(req as never, res, () => handler(req, res)));
  await new Promise<void>((r) => server.listen(0, r));
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const req = http.request({ port, method, path, headers: acceptEncoding ? { "accept-encoding": acceptEncoding } : {} }, (res) => {
        const parts: Buffer[] = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(parts) }));
      });
      req.on("error", reject);
      req.end();
    });
  } finally {
    server.close();
  }
}

const big = JSON.stringify({ rows: Array.from({ length: 400 }, (_, i) => ({ id: i, name: `bottle ${i}` })) });
const json: Handler = (_q, res) => {
  res.setHeader("Content-Type", "application/json");
  res.end(big);
};

describe("compressionMiddleware", () => {
  it("gzips a large JSON body when gzip is accepted", async () => {
    const r = await call(json, "gzip, deflate, br");
    expect(r.headers["content-encoding"]).toBe("gzip");
    expect(r.headers["vary"]).toMatch(/Accept-Encoding/i);
    expect(Number(r.headers["content-length"])).toBe(r.body.length);
    expect(r.body.length).toBeLessThan(big.length / 3);
    expect(gunzipSync(r.body).toString()).toBe(big);
  });

  it("passes through untouched when gzip is not accepted", async () => {
    for (const ae of [undefined, "identity", "br", "gzip;q=0"]) {
      const r = await call(json, ae);
      expect(r.headers["content-encoding"]).toBeUndefined();
      expect(r.body.toString()).toBe(big);
    }
  });

  it("does not encode twice when Content-Encoding is already set", async () => {
    const pre = Buffer.from("already-encoded".repeat(200));
    const r = await call((_q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Encoding", "br");
      res.end(pre);
    }, "gzip");
    expect(r.headers["content-encoding"]).toBe("br");
    expect(r.body.equals(pre)).toBe(true);
  });

  it("leaves small bodies alone", async () => {
    const r = await call((_q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end('{"ok":true}');
    }, "gzip");
    expect(r.headers["content-encoding"]).toBeUndefined();
    expect(r.body.toString()).toBe('{"ok":true}');
  });

  it("never holds back or encodes an event stream", async () => {
    const r = await call((_q, res) => {
      res.setHeader("Content-Type", "text/event-stream");
      res.write("data: " + "x".repeat(2000) + "\n\n");
      res.end("data: done\n\n");
    }, "gzip");
    expect(r.headers["content-encoding"]).toBeUndefined();
    expect(r.body.toString()).toContain("data: done");
  });

  it("does not touch non-text bodies", async () => {
    const png = Buffer.alloc(5000, 1);
    const r = await call((_q, res) => {
      res.setHeader("Content-Type", "image/png");
      res.end(png);
    }, "gzip");
    expect(r.headers["content-encoding"]).toBeUndefined();
    expect(r.body.equals(png)).toBe(true);
  });

  it("never encodes a range answer: a 206, or any answer naming a Content-Range", async () => {
    for (const status of [206, 200]) {
      const r = await call((_q, res) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Range", `bytes 0-${big.length - 1}/${big.length * 2}`);
        res.end(big);
      }, "gzip");
      expect(r.status).toBe(status);
      expect(r.headers["content-encoding"]).toBeUndefined();
      expect(r.headers["content-range"]).toBe(`bytes 0-${big.length - 1}/${big.length * 2}`);
      expect(r.body.toString()).toBe(big);
    }
  });

  // A handler that ends twice used to have its second body sent ahead of the
  // encoded one, and then zlib's callback threw ERR_HTTP_HEADERS_SENT outside
  // any handler: an uncaught exception, which ends the process.
  it("a second end while the body encodes is dropped, never sent and never thrown", async () => {
    const r = await call((_q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(big);
      res.end('{"second":true}');
      res.write("late");
    }, "gzip");
    expect(r.status).toBe(200);
    expect(r.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(r.body).toString()).toBe(big);
  });

  it("a dropped second end logs the path with a link token scrubbed and no query", async () => {
    const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    try {
      await call((_q, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(big);
        res.end("{}");
      }, "gzip", "GET", "/api/v1/calendar/feed/SECRETFEEDTOKEN/x.ics?key=SECRETQUERY");
      const said = warn.mock.calls.map((c) => String(c[0])).join("\n");
      expect(said).toContain("A second end of one answer was dropped");
      expect(said).toContain("/calendar/feed/<redacted>/x.ics");
      expect(said).not.toContain("SECRETFEEDTOKEN");
      expect(said).not.toContain("SECRETQUERY");
    } finally {
      warn.mockRestore();
    }
  });

  it("headers that went out while the body encoded get the plain body, not a throw", async () => {
    const r = await call((_q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(big);
      res.flushHeaders();
    }, "gzip");
    expect(r.headers["content-encoding"]).toBeUndefined();
    expect(r.body.toString()).toBe(big);
  });

  it("headers already out before the body are left alone", async () => {
    const r = await call((_q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.flushHeaders();
      res.end(big);
    }, "gzip");
    expect(r.headers["content-encoding"]).toBeUndefined();
    expect(r.body.toString()).toBe(big);
  });

  it("a failed encode sends the plain body", async () => {
    // The module object the middleware calls through (an `import * as` copy
    // would not be the one it reads `gzip` from).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const zlib = require("zlib") as typeof import("zlib");
    const spy = jest
      .spyOn(zlib, "gzip")
      .mockImplementation(((_b: unknown, cb: (e: Error | null, z?: Buffer) => void) => cb(new Error("zlib down"))) as never);
    try {
      const r = await call(json, "gzip");
      expect(r.headers["content-encoding"]).toBeUndefined();
      expect(Number(r.headers["content-length"])).toBe(big.length);
      expect(r.body.toString()).toBe(big);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the 304 and the ETag rules: weak ETag on an encoded body, a 304 untouched", async () => {
    const tagged = await call((_q, res) => {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("ETag", '"abc"');
      res.end(big);
    }, "gzip");
    expect(tagged.headers["etag"]).toBe('W/"abc"');
    const notModified = await call((_q, res) => {
      res.statusCode = 304;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("ETag", '"abc"');
      res.end();
    }, "gzip");
    expect(notModified.status).toBe(304);
    expect(notModified.headers["content-encoding"]).toBeUndefined();
    expect(notModified.headers["etag"]).toBe('"abc"');
  });
});

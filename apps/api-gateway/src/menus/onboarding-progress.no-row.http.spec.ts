import "reflect-metadata";
import { Test } from "@nestjs/testing";
import * as http from "http";
import { OnboardingController } from "./menus.controller";
import { MenusService } from "./menus.service";
import { InboundAddressService } from "../common/orchestrator/inbound-address.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";

/**
 * GET /onboarding/progress is asked on every page's cold load. For a person
 * with no setup record it answered 404, which the browser logs as a failed
 * request on every route (merge train B2 verify). No row is an answer, not an
 * error: the route now says 200 with an empty body, which the web reads as
 * `null` (services/api/menus.ts getOnboardingProgress), the same answer the
 * old 404 gave it. The PATCH on a person with no record still says 404, and a
 * read that fails is still an error, never an empty 200.
 *
 * Booted over real HTTP so the status on the wire is what is asserted, with
 * the real MenusService over a stub database.
 */
function call(
  port: number,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ code: number; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        port,
        path,
        method,
        headers: payload
          ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ code: res.statusCode ?? 0, body: text }));
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function database(row: { data: unknown; error: unknown }) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    update: () => chain,
    maybeSingle: () => Promise.resolve(row),
    single: () => Promise.resolve(row),
  };
  return { supabase: { from: () => chain } };
}

async function boot(row: { data: unknown; error: unknown }) {
  const svc = new MenusService(database(row) as any, {} as any, {} as any, {} as any);
  const mod = await Test.createTestingModule({
    controllers: [OnboardingController],
    providers: [
      { provide: MenusService, useValue: svc },
      { provide: InboundAddressService, useValue: {} },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (ctx: any) => {
        ctx.switchToHttp().getRequest().user = { userId: "u-without-a-row", restaurantId: "r1", role: "owner" };
        return true;
      },
    })
    .compile();
  const app = mod.createNestApplication({ logger: false });
  app.setGlobalPrefix("api/v1");
  await app.init();
  const server: http.Server = app.getHttpServer();
  await new Promise<void>((r) => server.listen(0, r));
  return { app, port: (server.address() as any).port as number };
}

describe("GET /onboarding/progress for a person with no setup record", () => {
  it("answers 200 with an empty body, not 404", async () => {
    const { app, port } = await boot({ data: null, error: null });
    try {
      const res = await call(port, "GET", "/api/v1/onboarding/progress");
      expect(res.code).toBe(200);
      expect(res.body).toBe("");
    } finally {
      await app.close();
    }
  });

  it("still answers a failed read as an error, not an empty 200", async () => {
    const { app, port } = await boot({ data: null, error: { message: "boom" } });
    try {
      const res = await call(port, "GET", "/api/v1/onboarding/progress");
      expect(res.code).toBeGreaterThanOrEqual(500);
    } finally {
      await app.close();
    }
  });

  it("still answers a PATCH with no record to update as 404", async () => {
    const { app, port } = await boot({ data: null, error: null });
    try {
      const res = await call(port, "PATCH", "/api/v1/onboarding/progress", { checklist_dismissed: true });
      expect(res.code).toBe(404);
    } finally {
      await app.close();
    }
  });
});

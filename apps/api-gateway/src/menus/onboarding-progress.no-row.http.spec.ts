import "reflect-metadata";
import { Test } from "@nestjs/testing";
import * as http from "http";
import { OnboardingController } from "./menus.controller";
import { MenusService } from "./menus.service";
import { InboundAddressService } from "../common/orchestrator/inbound-address.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { OrganizationsService } from "../organizations/organizations.service";

/**
 * GET /onboarding/progress is asked on every page's cold load. It answered 404
 * when there was nothing to read, which the browser logs as a failed request on
 * every route (merge train B2 verify). Nothing to read is an answer, not an
 * error.
 *
 * Batch B3 reads the setup from the house's own tables (OB-1), so a person with
 * no setup row is not "nothing": they get their house's setup, with id null.
 * The only GET left with nothing to read is a session in no house: the route
 * answers it 200 with an empty body, which the web reads as `null`
 * (services/api/menus.ts getOnboardingProgress). A PATCH from a session in no
 * house still says 404 (there is nowhere to write the answer), and a read that
 * fails is still an error, never an empty 200.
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

/** Every query in the chain resolves to `row`; a list read with no data is empty. */
function database(row: { data: unknown; error: unknown }) {
  const chain: any = new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === "then")
          return (ok: any, bad: any) => Promise.resolve(row).then(ok, bad);
        if (key === "maybeSingle" || key === "single") return () => Promise.resolve(row);
        return () => chain;
      },
    },
  );
  return { supabase: { from: () => chain, rpc: () => chain } };
}

async function boot(
  row: { data: unknown; error: unknown },
  restaurantId: string | undefined,
) {
  const svc = new MenusService(database(row) as any, {} as any, {} as any, {} as any);
  const mod = await Test.createTestingModule({
    controllers: [OnboardingController],
    providers: [
      { provide: MenusService, useValue: svc },
      { provide: InboundAddressService, useValue: {} },
      { provide: OrganizationsService, useValue: {} },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (ctx: any) => {
        ctx.switchToHttp().getRequest().user = { userId: "u-without-a-row", restaurantId, role: "owner" };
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

describe("GET /onboarding/progress when there is no setup record", () => {
  it("a session in no house: 200 with an empty body, not 404", async () => {
    const { app, port } = await boot({ data: null, error: null }, undefined);
    try {
      const res = await call(port, "GET", "/api/v1/onboarding/progress");
      expect(res.code).toBe(200);
      expect(res.body).toBe("");
    } finally {
      await app.close();
    }
  });

  it("a person with no row in a house: 200 with the house's setup, id null", async () => {
    const { app, port } = await boot({ data: null, error: null }, "r1");
    try {
      const res = await call(port, "GET", "/api/v1/onboarding/progress");
      expect(res.code).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.id).toBeNull();
      expect(body.restaurant_id).toBe("r1");
      expect(body.menu_current).toBe(false);
      expect(body.completed_at).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("still answers a failed read as an error, not an empty 200", async () => {
    const { app, port } = await boot({ data: null, error: { message: "boom" } }, "r1");
    try {
      const res = await call(port, "GET", "/api/v1/onboarding/progress");
      expect(res.code).toBeGreaterThanOrEqual(500);
    } finally {
      await app.close();
    }
  });

  it("still answers a PATCH from a session in no house as 404", async () => {
    const { app, port } = await boot({ data: null, error: null }, undefined);
    try {
      const res = await call(port, "PATCH", "/api/v1/onboarding/progress", { checklist_dismissed: true });
      expect(res.code).toBe(404);
    } finally {
      await app.close();
    }
  });
});

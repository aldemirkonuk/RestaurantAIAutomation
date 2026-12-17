import "reflect-metadata";
import {
  ForbiddenException,
  INestApplication,
  NotFoundException,
  UnprocessableEntityException,
  ValidationPipe,
} from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { JwtService } from "@nestjs/jwt";
import { AddressInfo } from "net";
import { AuthService } from "../auth/auth.service";
import { JwtStrategy } from "../auth/strategies/jwt.strategy";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { ROLES_KEY } from "../auth/decorators/roles.decorator";
import { TokenBlacklistService } from "../auth/services/token-blacklist.service";
import { DatabaseService } from "../database/database.service";
import { asDatabaseService, makeStubDb } from "../team/testing/supabase-stub";
import { PosHubController } from "./pos-hub.controller";
import { PosHubService } from "./pos-hub.service";
import { CatalogMatcherService } from "./catalog-matcher.service";
import { PosMappingReviewService } from "./pos-mapping-review.service";
import { PosHistoryImportService } from "./pos-history-import.service";
import { PosDayImportService } from "./day-import";
import { OrganizationsService } from "../organizations/organizations.service";
import { PosWebhookKeysService } from "./pos-webhook-keys.service";

/**
 * r115 drinks-g1, S5: PATCH /pos-hub/mappings/:restaurantId/:mappingId/serves
 * sets how many serves of its recipe one sale of a till button is. It moves
 * what every later sale draws and counts, so it is an owner's or a manager's
 * write. Staff and another house never reach the service; a mapping of
 * another house is a 403 and a shelf-good button a 422, with nothing written.
 */

type Row = Record<string, any>;

const R = "r-house";
const NEGRONI = "cocktail-negroni";

function writer(client: any): PosHubService {
  const svc = Object.create(PosHubService.prototype) as any;
  svc.dbService = { getClient: () => client };
  svc.logger = { error: () => {}, warn: () => {}, log: () => {}, debug: () => {} };
  return svc as PosHubService;
}

describe("setServesPerSale refuses what is not this house's recipe button", () => {
  function client(row: Row | null) {
    const updates: Row[] = [];
    const c: any = {
      from() {
        let patch: Row | null = null;
        const q: any = {
          select: () => q,
          eq: () => q,
          update: (p: Row) => ((patch = p), updates.push(p), q),
          maybeSingle: async () => ({ data: row, error: null }),
          single: async () => ({ data: { id: row?.id, serves_per_sale: patch?.serves_per_sale, serves_per_sale_set_at: patch?.serves_per_sale_set_at }, error: null }),
        };
        return q;
      },
    };
    return { c, updates };
  }

  it("another house's mapping is a 403 and nothing is written", async () => {
    const { c, updates } = client({ id: "m1", restaurant_id: "r-other", cocktail_id: NEGRONI });
    await expect(writer(c).setServesPerSale(R, "m1", 4)).rejects.toBeInstanceOf(ForbiddenException);
    expect(updates).toHaveLength(0);
  });

  it("a shelf-good button is a 422 and nothing is written", async () => {
    const { c, updates } = client({ id: "m1", restaurant_id: R, cocktail_id: null });
    await expect(writer(c).setServesPerSale(R, "m1", 4)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(updates).toHaveLength(0);
  });

  it("an unknown mapping is a 404", async () => {
    const { c } = client(null);
    await expect(writer(c).setServesPerSale(R, "m1", 4)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("this house's recipe button is saved with the day it applies from", async () => {
    const { c, updates } = client({ id: "m1", restaurant_id: R, cocktail_id: NEGRONI });
    const out = await writer(c).setServesPerSale(R, "m1", 4);
    expect(updates[0]).toMatchObject({ serves_per_sale: 4, serves_per_sale_set_at: expect.any(String) });
    expect(out).toEqual({ id: "m1", servesPerSale: 4, servesPerSaleFrom: expect.any(String) });
  });
});

// The real request path. Staff and another house never reach the service.

const SECRET = "test-secret-for-serves-per-sale";
const HOUSE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HOUSE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PEOPLE = {
  staff: "11111111-1111-4111-8111-111111111111",
  manager: "22222222-2222-4222-8222-222222222222",
  owner: "33333333-3333-4333-8333-333333333333",
  ownerOfB: "66666666-6666-4666-8666-666666666666",
} as const;
type Who = keyof typeof PEOPLE;
const HOUSE_OF: Record<Who, string> = { staff: HOUSE_A, manager: HOUSE_A, owner: HOUSE_A, ownerOfB: HOUSE_B };
const ROLE_OF: Record<Who, string> = { staff: "staff", manager: "manager", owner: "owner", ownerOfB: "owner" };

describe("S5: PATCH /pos-hub/mappings/:restaurantId/:mappingId/serves", () => {
  const calls: Array<[string, string, unknown]> = [];
  const posHub = {
    setServesPerSale: async (r: string, m: string, v: unknown) => {
      calls.push([r, m, v]);
      return { id: m, servesPerSale: v, servesPerSaleFrom: "2026-12-12T10:00:00Z" };
    },
  };
  let app: INestApplication;
  let base: string;
  const jwt = new JwtService({ secret: SECRET });
  const tokenFor = (who: Who) =>
    jwt.sign({ sub: PEOPLE[who], email: `${who}@house.test`, role: ROLE_OF[who], restaurantId: HOUSE_OF[who] });
  const ORIGINAL_SECRET = process.env.JWT_SECRET;

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const db = makeStubDb({
      users: (Object.keys(PEOPLE) as Who[]).map((who) => ({
        user_id: PEOPLE[who],
        email: `${who}@house.test`,
        name: who,
        role: ROLE_OF[who],
        restaurant_id: HOUSE_OF[who],
        email_verified: true,
      })),
      user_restaurant_access: (Object.keys(PEOPLE) as Who[]).map((who) => ({
        user_id: PEOPLE[who],
        restaurant_id: HOUSE_OF[who],
        role: ROLE_OF[who],
        is_active: true,
      })),
    });
    const auth = new AuthService(
      new JwtService({}),
      { get: (k: string) => (k === "JWT_SECRET" ? SECRET : undefined) } as any,
      asDatabaseService(db),
      { isBlacklisted: async () => false } as any,
      { sendEmail: async () => undefined } as any,
    );
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [PosHubController],
      providers: [
        JwtAuthGuard,
        JwtStrategy,
        { provide: AuthService, useValue: auth },
        { provide: TokenBlacklistService, useValue: { isBlacklisted: async () => false } },
        { provide: DatabaseService, useValue: asDatabaseService(db) },
        { provide: PosHubService, useValue: posHub },
        { provide: CatalogMatcherService, useValue: {} },
        { provide: PosMappingReviewService, useValue: {} },
        { provide: PosHistoryImportService, useValue: {} },
        { provide: PosDayImportService, useValue: {} },
        { provide: OrganizationsService, useValue: {} },
        { provide: PosWebhookKeysService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, "127.0.0.1");
    const { port } = app.getHttpServer().address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app?.close();
    if (ORIGINAL_SECRET === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = ORIGINAL_SECRET;
  });

  beforeEach(() => {
    calls.length = 0;
  });

  const patch = async (who: Who, house: string = HOUSE_A) => {
    const res = await fetch(`${base}/pos-hub/mappings/${house}/m1/serves`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${tokenFor(who)}`, "content-type": "application/json" },
      body: JSON.stringify({ serves_per_sale: 4 }),
    });
    return { status: res.status };
  };

  it("staff get 403 and the service is never asked", async () => {
    expect((await patch("staff")).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("an owner of another house gets 403 and the service is never asked", async () => {
    expect((await patch("ownerOfB", HOUSE_A)).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it.each(["owner", "manager"] as const)("%s of the house sets it", async (who) => {
    expect((await patch(who)).status).toBe(200);
    expect(calls).toEqual([[HOUSE_A, "m1", 4]]);
  });

  it("the route declares RolesGuard and @Roles(owner, manager) itself", () => {
    const fn = (PosHubController.prototype as unknown as Record<string, object>).setServesPerSale;
    expect(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, fn)).toEqual(["owner", "manager"]);
  });
});

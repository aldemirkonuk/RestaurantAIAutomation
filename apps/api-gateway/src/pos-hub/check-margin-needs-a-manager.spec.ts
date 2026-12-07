/**
 * `GET /pos-hub/check-margin/:restaurantId/:checkId` is an owner's or a
 * manager's read, refused on the server (B2 merge-train walk, 2026-12-04).
 *
 * WHY THIS EXISTS
 * ---------------
 * The route (table side D4, 7c4813baf) answers a check's revenue, the cost
 * kept at sale, the margin and the margin percent. It carried only the
 * class-level `JwtAuthGuard`, which checks the house and never the role. The
 * walk reproduced it on the local stack: a staff session of the house read
 * revenue 12, cost 3.5, margin 8.5, marginPct 70.8 for check CHKX1. The line
 * the gateway already draws elsewhere (`seesHouseAmounts`, DASH-W22; the
 * inventory and ledger routes' `WithholdCostFromStaffInterceptor`) is that
 * staff see counts, not what the house paid, and a margin beside a price gives
 * the cost back.
 *
 * WHY A 403 AND NOT THE WITHHOLDING INTERCEPTOR
 * --------------------------------------------
 * Every figure on this route is cost or derived from cost; with them nulled
 * the answer is a list of wine names and volumes that says nothing. No web or
 * mobile caller asks for it (grep, 2026-12-04), so no staff screen loses
 * anything. And `COST_FIELDS` does not name `cost`, `margin`, `marginPct` or
 * `revenue`, so the interceptor as it stands would have passed every figure
 * through; widening it to those generic keys would reach every inventory
 * route's body as well.
 *
 * Everything on the request path is real: `PosHubController` and its
 * decorators, `JwtAuthGuard` (which also runs the tenant match), passport
 * verifying a token signed with @nestjs/jwt, `JwtStrategy`, `RolesGuard`, and
 * `AuthService.validateJwtPayload` reading the caller's access row from a
 * filter-honouring stub database. The service is a recording fake whose
 * answer is the real `checkMarginFromRows` over one consumption row, so an
 * admitted call returns the shape the route returns and a refused one is a
 * call that never reached the service.
 *
 * Tests marked [REVERT-FAILS] fail with the route's `@UseGuards(RolesGuard)`
 * and `@Roles("owner", "manager")` removed (checked 2026-12-04).
 */
import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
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
import { PosWebhookKeysService } from "./pos-webhook-keys.service";
import { OrganizationsService } from "../organizations/organizations.service";
import { checkMarginFromRows } from "./sale-cost";

const SECRET = "test-secret-for-check-margin-needs-a-manager";
const HOUSE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HOUSE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHECK = "CHKX1";

const PEOPLE = {
  staff: "11111111-1111-4111-8111-111111111111",
  manager: "22222222-2222-4222-8222-222222222222",
  owner: "33333333-3333-4333-8333-333333333333",
  // An access row naming no role, whose `users.role` and token say manager.
  unroled: "55555555-5555-4555-8555-555555555555",
  // A manager the house has since made staff; the token still says manager.
  demoted: "77777777-7777-4777-8777-777777777777",
  // An owner, but of house B.
  ownerOfB: "66666666-6666-4666-8666-666666666666",
} as const;
type Who = keyof typeof PEOPLE;
const HOUSE_OF: Record<Who, string> = {
  staff: HOUSE_A,
  manager: HOUSE_A,
  owner: HOUSE_A,
  unroled: HOUSE_A,
  demoted: HOUSE_A,
  ownerOfB: HOUSE_B,
};
const ROLE_OF: Record<Who, string | null> = {
  staff: "staff",
  manager: "manager",
  owner: "owner",
  unroled: null,
  demoted: "staff",
  ownerOfB: "owner",
};
const CLAIMED_ROLE_OF: Partial<Record<Who, string>> = {
  unroled: "manager",
  demoted: "manager",
};

/** The walk's row: one glass of wine sold for 12 that cost 3.5 at sale. */
const ROW = {
  wine_name: "Albariño 2022",
  quantity: 1,
  volume_ml: 150,
  total_revenue: 12,
  cost_at_sale: 3.5,
  cost_basis: "invoiced_lot_wac",
  notes: `pos:simpos:${CHECK}:line-1`,
};

const calls: Array<[string, string]> = [];
const posHub = {
  getCheckMargin: async (restaurantId: string, checkId: string) => {
    calls.push([restaurantId, checkId]);
    return { externalCheckId: checkId, ...checkMarginFromRows([ROW]) };
  },
};

let app: INestApplication;
let base: string;
const jwt = new JwtService({ secret: SECRET });
const tokenFor = (who: Who) =>
  jwt.sign({
    sub: PEOPLE[who],
    email: `${who}@house.test`,
    role: CLAIMED_ROLE_OF[who] ?? ROLE_OF[who] ?? "staff",
    restaurantId: HOUSE_OF[who],
  });
const ORIGINAL_SECRET = process.env.JWT_SECRET;

beforeAll(async () => {
  process.env.JWT_SECRET = SECRET;
  const db = makeStubDb({
    users: (Object.keys(PEOPLE) as Who[]).map((who) => ({
      user_id: PEOPLE[who],
      email: `${who}@house.test`,
      name: who,
      role: CLAIMED_ROLE_OF[who] ?? ROLE_OF[who],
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
      {
        provide: TokenBlacklistService,
        useValue: { isBlacklisted: async () => false },
      },
      { provide: DatabaseService, useValue: asDatabaseService(db) },
      { provide: PosHubService, useValue: posHub },
      { provide: CatalogMatcherService, useValue: {} },
      { provide: PosMappingReviewService, useValue: {} },
      // Batch B3 (#2910) gave the controller the till-history service; this
      // spec asks none of its routes.
      { provide: PosHistoryImportService, useValue: {} },
      // Batch B4 gave it the one-day till import and the house's organisation
      // read (POST /pos-hub/import/:restaurantId/day); this spec asks neither.
      { provide: PosDayImportService, useValue: {} },
      { provide: OrganizationsService, useValue: {} },
      // r114 onboarding-r114-g1: the house's till key; this spec asks none.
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

async function checkMargin(who: Who, house: string = HOUSE_A) {
  const res = await fetch(`${base}/pos-hub/check-margin/${house}/${CHECK}`, {
    headers: { authorization: `Bearer ${tokenFor(who)}` },
  });
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null };
}

describe("a check's margin is refused to anyone who does not hold the house's money", () => {
  it.each(["staff", "unroled", "demoted"] as const)(
    "[REVERT-FAILS] %s: 403 from RolesGuard, and the service is never asked",
    async (who) => {
      const res = await checkMargin(who);
      expect(res.status).toBe(403);
      expect(res.body?.message).toBe("Forbidden resource");
      // None of the walk's figures reach the body.
      for (const figure of ["3.5", "8.5", "70.8"]) {
        expect(res.text).not.toContain(figure);
      }
      expect(calls).toEqual([]);
    },
  );

  it("an owner of another house is refused by the tenant match before the role gate", async () => {
    const res = await checkMargin("ownerOfB", HOUSE_A);
    expect(res.status).toBe(403);
    expect(res.text).not.toContain("3.5");
    expect(calls).toEqual([]);
  });
});

describe.each(["owner", "manager"] as const)("as %s of the house", (who) => {
  it("reads the check's cost and margin from the cost kept at sale", async () => {
    const res = await checkMargin(who);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      externalCheckId: CHECK,
      revenue: 12,
      cost: 3.5,
      margin: 8.5,
      marginPct: 70.8,
    });
    expect(calls).toEqual([[HOUSE_A, CHECK]]);
  });
});

describe("the route declares the gate itself", () => {
  it("[REVERT-FAILS] checkMargin carries RolesGuard and @Roles(owner, manager)", () => {
    const fn = (PosHubController.prototype as unknown as Record<string, object>)
      .checkMargin;
    expect(typeof fn).toBe("function");
    expect(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, fn)).toEqual(["owner", "manager"]);
  });

  it("the class guard is still JwtAuthGuard alone, so no other pos-hub route's access moved", () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PosHubController)).toEqual([
      JwtAuthGuard,
    ]);
  });
});

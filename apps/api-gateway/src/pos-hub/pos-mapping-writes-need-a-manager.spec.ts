/**
 * Linking a till button to a good is an owner's or a manager's write
 * (r113 onboarding-r113-7).
 *
 * WHY THIS EXISTS
 * ---------------
 * The r113 gap read said the catalog-match routes behind /house's "Link them"
 * sheet let any signed-in person reach another house. That half was wrong:
 * `JwtAuthGuard` runs `assertTenantMatch` on `:restaurantId`, so a session for
 * house B is refused on house A's path (pinned below). The other half was
 * right: inside the house the seven routes that write `pos_item_mappings` or
 * its proposals carried no role check, so a staff session could approve a
 * proposal and its sale size, which decides how much stock every later sale of
 * that button draws. The web already offers these only to owners and managers
 * (InventoryNext `canManage`, TillPars on /house), except the legacy
 * InventoryCommandPage, which this change gates too.
 *
 * Everything on the request path is real, as in
 * `check-margin-needs-a-manager.spec.ts`: the controller and its decorators,
 * `JwtAuthGuard` (tenant match), passport over a signed token, `JwtStrategy`,
 * `RolesGuard`, and `AuthService.validateJwtPayload` reading the caller's
 * access row from a stub database. The services are recording fakes, so a
 * refused call is one that never reached them.
 *
 * [REVERT-FAILS]: fails with the route's `@UseGuards(RolesGuard)` and
 * `@Roles("owner", "manager")` removed.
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
import { OrganizationsService } from "../organizations/organizations.service";
import { PosWebhookKeysService } from "./pos-webhook-keys.service";

const SECRET = "test-secret-for-pos-mapping-writes-need-a-manager";
const HOUSE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HOUSE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROPOSAL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MAPPING = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const PEOPLE = {
  staff: "11111111-1111-4111-8111-111111111111",
  manager: "22222222-2222-4222-8222-222222222222",
  owner: "33333333-3333-4333-8333-333333333333",
  // A manager the house has since made staff; the token still says manager.
  demoted: "77777777-7777-4777-8777-777777777777",
  // The platform admin is not a role in a house (ADR 0164, ADR 0317).
  admin: "88888888-8888-4888-8888-888888888888",
  ownerOfB: "66666666-6666-4666-8666-666666666666",
} as const;
type Who = keyof typeof PEOPLE;
const HOUSE_OF: Record<Who, string> = {
  staff: HOUSE_A,
  manager: HOUSE_A,
  owner: HOUSE_A,
  demoted: HOUSE_A,
  admin: HOUSE_A,
  ownerOfB: HOUSE_B,
};
const ROLE_OF: Record<Who, string> = {
  staff: "staff",
  manager: "manager",
  owner: "owner",
  demoted: "staff",
  admin: "admin",
  ownerOfB: "owner",
};
const CLAIMED_ROLE_OF: Partial<Record<Who, string>> = { demoted: "manager" };

const calls: string[] = [];
const rec = (name: string) => async (..._args: unknown[]) => {
  calls.push(name);
  return { ok: true };
};
const catalogMatcher = {
  pullAndMatch: rec("pullAndMatch"),
  listProposals: rec("listProposals"),
  approveProposalsBatch: rec("approveProposalsBatch"),
  approveProposal: rec("approveProposal"),
  rejectProposal: rec("rejectProposal"),
};
const mappingReview = {
  setSaleUnitBatch: rec("setSaleUnitBatch"),
  setSaleUnit: rec("setSaleUnit"),
  listNeedingSaleUnit: rec("listNeedingSaleUnit"),
  listUnresolvedLines: rec("listUnresolvedLines"),
};
const posHub = {
  upsertItemMapping: rec("upsertItemMapping"),
  listItemMappings: rec("listItemMappings"),
};

/** The seven writes: method, path under the house, body, the fake it reaches. */
const WRITES: Array<[string, string, unknown, string]> = [
  ["catalogMatch", "catalog-match/{h}", { source: "simpos" }, "pullAndMatch"],
  [
    "approveProposals",
    "catalog-match/{h}/proposals/approve",
    { items: [{ proposal_id: PROPOSAL, sale_unit: "glass", sale_volume_ml: 150 }] },
    "approveProposalsBatch",
  ],
  [
    "approveProposal",
    `catalog-match/{h}/proposals/${PROPOSAL}/approve`,
    { sale_unit: "bottle", sale_volume_ml: 750 },
    "approveProposal",
  ],
  ["rejectProposal", `catalog-match/{h}/proposals/${PROPOSAL}/reject`, {}, "rejectProposal"],
  ["upsertMapping", "mappings/{h}", { item_name: "Rioja", is_wine: true }, "upsertItemMapping"],
  [
    "setSaleUnitBatch",
    "mappings/{h}/sale-unit",
    { items: [{ mapping_id: MAPPING, sale_unit: "glass" }] },
    "setSaleUnitBatch",
  ],
  ["setSaleUnit", `mappings/{h}/${MAPPING}/sale-unit`, { sale_unit: "glass" }, "setSaleUnit"],
];

let app: INestApplication;
let base: string;
const jwt = new JwtService({ secret: SECRET });
const tokenFor = (who: Who) =>
  jwt.sign({
    sub: PEOPLE[who],
    email: `${who}@house.test`,
    role: CLAIMED_ROLE_OF[who] ?? ROLE_OF[who],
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
      { provide: TokenBlacklistService, useValue: { isBlacklisted: async () => false } },
      { provide: DatabaseService, useValue: asDatabaseService(db) },
      { provide: PosHubService, useValue: posHub },
      { provide: CatalogMatcherService, useValue: catalogMatcher },
      { provide: PosMappingReviewService, useValue: mappingReview },
      { provide: PosHistoryImportService, useValue: {} },
      { provide: PosDayImportService, useValue: {} },
      { provide: OrganizationsService, useValue: {} },
      // r115: #3138 gives the controller the house webhook keys; these routes never read them.
      { provide: PosWebhookKeysService, useValue: {} },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  // Mirrors main.ts.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }));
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

async function call(who: Who, method: "GET" | "POST", path: string, body?: unknown, house = HOUSE_A) {
  const res = await fetch(`${base}/pos-hub/${path.replace("{h}", house)}`, {
    method,
    headers: { authorization: `Bearer ${tokenFor(who)}`, "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe.each(WRITES)("%s", (_name, path, body, fake) => {
  it.each(["staff", "demoted", "admin"] as const)(
    "[REVERT-FAILS] %s of the house: 403, and nothing is written",
    async (who) => {
      const res = await call(who, "POST", path, body);
      expect(res.status).toBe(403);
      expect(calls).toEqual([]);
    },
  );

  it.each(["owner", "manager"] as const)("%s of the house: reaches the write", async (who) => {
    const res = await call(who, "POST", path, body);
    expect(res.status).toBe(201);
    expect(calls).toEqual([fake]);
  });

  it("an owner of another house is refused by the tenant match", async () => {
    const res = await call("ownerOfB", "POST", path, body, HOUSE_A);
    expect(res.status).toBe(403);
    expect(res.body?.message).toBe("Tenant isolation violation");
    expect(calls).toEqual([]);
  });
});

describe("the reads stay open to the house", () => {
  it.each([
    ["catalog-match/{h}/proposals", "listProposals"],
    ["mappings/{h}", "listItemMappings"],
    ["mappings/{h}/sale-unit-review", "listNeedingSaleUnit"],
    ["unresolved/{h}", "listUnresolvedLines"],
  ])("staff read %s", async (path, fake) => {
    const res = await call("staff", "GET", path);
    expect(res.status).toBe(200);
    expect(calls).toEqual([fake]);
  });

  it("an owner of house B cannot read house A's proposals", async () => {
    const res = await call("ownerOfB", "GET", "catalog-match/{h}/proposals", undefined, HOUSE_A);
    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe("each write declares the gate itself", () => {
  it.each(WRITES.map(([name]) => name))("[REVERT-FAILS] %s carries RolesGuard and @Roles(owner, manager)", (name) => {
    const fn = (PosHubController.prototype as unknown as Record<string, object>)[name];
    expect(typeof fn).toBe("function");
    expect(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, fn)).toEqual(["owner", "manager"]);
  });

  it("the class guard is still JwtAuthGuard alone", () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PosHubController)).toEqual([JwtAuthGuard]);
  });
});

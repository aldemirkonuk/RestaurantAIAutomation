/**
 * r114 onboarding-r114-g1: a house connects its till live with its own key.
 *
 * Before this the webhook secret was env-only (resolveWebhookSecret: per
 * connection, per provider, legacy global), so every live till needed an
 * operator, and a per-provider secret could not be handed to one house: it
 * signs for every house on that provider.
 *
 * Real on the request path: PosHubController and its decorators, JwtAuthGuard
 * (tenant match), passport + JwtStrategy, RolesGuard, PosWebhookKeysService
 * with the real TokenCryptoService. The database is the filter-honouring stub.
 * The key signing a sale is the next PR (the per-house rung).
 * Tests marked [REVERT-FAILS] were run against the mutants named in the PR.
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
import { TokenCryptoService } from "../common/crypto/token-crypto.service";
import { asDatabaseService, makeStubDb, StubDb } from "../team/testing/supabase-stub";
import { PosHubController } from "./pos-hub.controller";
import { PosHubService } from "./pos-hub.service";
import { PosWebhookKeysService } from "./pos-webhook-keys.service";
import { CatalogMatcherService } from "./catalog-matcher.service";
import { PosMappingReviewService } from "./pos-mapping-review.service";
import { PosHistoryImportService } from "./pos-history-import.service";
import { PosDayImportService } from "./day-import";
import { OrganizationsService } from "../organizations/organizations.service";

const SECRET = "test-secret-for-pos-webhook-keys";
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

let app: INestApplication;
let base: string;
let db: StubDb;
let keys: PosWebhookKeysService;
const jwt = new JwtService({ secret: SECRET });
const tokenFor = (who: Who) =>
  jwt.sign({ sub: PEOPLE[who], email: `${who}@house.test`, role: ROLE_OF[who], restaurantId: HOUSE_OF[who] });
const saved = { jwt: process.env.JWT_SECRET };


beforeAll(async () => {
  process.env.JWT_SECRET = SECRET;
  db = makeStubDb({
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
    pos_webhook_keys: [],
  });
  const dbs = asDatabaseService(db);
  const auth = new AuthService(
    new JwtService({}),
    { get: (k: string) => (k === "JWT_SECRET" ? SECRET : undefined) } as any,
    dbs,
    { isBlacklisted: async () => false } as any,
    { sendEmail: async () => undefined } as any,
  );
  const cryptoSvc = new TokenCryptoService({ get: (k: string) => (k === "INTEGRATION_TOKEN_ENCRYPTION_KEY" ? "a".repeat(64) : undefined) } as any);
  keys = new PosWebhookKeysService(dbs, cryptoSvc);
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
    controllers: [PosHubController],
    providers: [
      JwtAuthGuard,
      JwtStrategy,
      { provide: AuthService, useValue: auth },
      { provide: TokenBlacklistService, useValue: { isBlacklisted: async () => false } },
      { provide: DatabaseService, useValue: dbs },
      { provide: PosHubService, useValue: {} },
      { provide: PosWebhookKeysService, useValue: keys },
      { provide: CatalogMatcherService, useValue: {} },
      { provide: PosMappingReviewService, useValue: {} },
      { provide: PosHistoryImportService, useValue: {} },
      { provide: PosDayImportService, useValue: {} },
      { provide: OrganizationsService, useValue: {} },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false, rawBody: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  if (saved.jwt === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = saved.jwt;
});

beforeEach(() => {
  db.tables.pos_webhook_keys.length = 0;
  (keys as any).cache.clear();
});

async function mint(who: Who, house = HOUSE_A) {
  const res = await fetch(`${base}/pos-hub/keys/${house}`, {
    method: "POST",
    headers: { authorization: `Bearer ${tokenFor(who)}` },
  });
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null };
}

describe("only the owner of the house mints its till key", () => {
  it.each(["staff", "manager"] as const)("[REVERT-FAILS] %s: 403, no key made", async (who) => {
    const res = await mint(who);
    expect(res.status).toBe(403);
    expect(db.tables.pos_webhook_keys).toEqual([]);
  });

  it("an owner of another house is refused", async () => {
    const res = await mint("ownerOfB", HOUSE_A);
    expect(res.status).toBe(403);
    expect(db.tables.pos_webhook_keys).toEqual([]);
  });

  it("the route declares RolesGuard and @Roles(owner)", () => {
    const fn = (PosHubController.prototype as any).mintKey;
    expect(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, fn)).toEqual(["owner"]);
  });
});

describe("the key is shown once and kept encrypted", () => {
  it("[REVERT-FAILS] the owner gets the secret and the path; the row holds ciphertext only", async () => {
    const res = await mint("owner");
    expect(res.status).toBe(201);
    expect(res.body.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.path).toBe(`/pos-hub/webhook/generic_webhook/${HOUSE_A}`);
    expect(res.body.rotated).toBe(false);
    const [row] = db.tables.pos_webhook_keys;
    expect(row.restaurant_id).toBe(HOUSE_A);
    expect(row.created_by).toBe(PEOPLE.owner);
    expect(row.secret_enc).toMatch(/^v1\./);
    expect(JSON.stringify(row)).not.toContain(res.body.secret);
  });

  it("[REVERT-FAILS] a second mint rotates: a new secret over the same row", async () => {
    const first = (await mint("owner")).body.secret;
    const second = await mint("owner");
    expect(second.body.rotated).toBe(true);
    expect(second.body.secret).not.toBe(first);
    expect(db.tables.pos_webhook_keys).toHaveLength(1);
    expect(db.tables.pos_webhook_keys[0].rotated_at).toEqual(expect.any(String));
  });
});

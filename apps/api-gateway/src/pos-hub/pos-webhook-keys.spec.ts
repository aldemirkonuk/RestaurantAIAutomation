/**
 * r114 onboarding-r114-g1: a house connects its till live with its own key.
 *
 * Before this the webhook secret was env-only (resolveWebhookSecret: per
 * connection, per provider, legacy global), so every live till needed an
 * operator, and a per-provider secret could not be handed to one house: it
 * signs for every house on that provider.
 *
 * Real on the request path: PosHubController and its decorators, JwtAuthGuard
 * (tenant match), passport + JwtStrategy, RolesGuard, PosHubService's HMAC
 * check and dry run, PosWebhookKeysService with the real TokenCryptoService.
 * The database is the filter-honouring stub; ingest is a spy.
 * Tests marked [REVERT-FAILS] were run against the mutants named in the PR.
 */
import "reflect-metadata";
import * as crypto from "crypto";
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
const HOUSE_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PEOPLE = {
  staff: "11111111-1111-4111-8111-111111111111",
  manager: "22222222-2222-4222-8222-222222222222",
  owner: "33333333-3333-4333-8333-333333333333",
  ownerOfB: "66666666-6666-4666-8666-666666666666",
} as const;
type Who = keyof typeof PEOPLE;
const HOUSE_OF: Record<Who, string> = { staff: HOUSE_A, manager: HOUSE_A, owner: HOUSE_A, ownerOfB: HOUSE_B };
const ROLE_OF: Record<Who, string> = { staff: "staff", manager: "manager", owner: "owner", ownerOfB: "owner" };
const ENV = "POS_WEBHOOK_SECRET_GENERIC_WEBHOOK";

let app: INestApplication;
let base: string;
let db: StubDb;
let posHub: PosHubService;
let keys: PosWebhookKeysService;
let ingest: jest.SpyInstance;
const jwt = new JwtService({ secret: SECRET });
const tokenFor = (who: Who) =>
  jwt.sign({ sub: PEOPLE[who], email: `${who}@house.test`, role: ROLE_OF[who], restaurantId: HOUSE_OF[who] });
const saved = { jwt: process.env.JWT_SECRET, env: process.env[ENV] };

const CHECK = JSON.stringify([
  {
    externalCheckId: "T1",
    closedAt: "2029-10-10T20:14:00Z",
    items: [
      { name: "House Red glass", qty: 2, price: 9 },
      { name: "Unlinked Spritz", qty: 1, price: 11 },
    ],
  },
]);
const sign = (secret: string, house: string, body = CHECK) =>
  crypto.createHmac("sha256", secret).update(`generic_webhook:${house}.${body}`).digest("hex");

const signDry = (secret: string, house: string, body = CHECK) =>
  crypto.createHmac("sha256", secret).update(`generic_webhook:${house}:dry-run.${body}`).digest("hex");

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
    pos_item_mappings: [
      { restaurant_id: HOUSE_A, source: "generic_webhook", item_name: "House Red glass", inventory_id: "inv-1", sale_unit: "glass", sale_volume_ml: 150 },
    ],
  });
  const dbs = asDatabaseService(db);
  const auth = new AuthService(
    new JwtService({}),
    { get: (k: string) => (k === "JWT_SECRET" ? SECRET : undefined) } as any,
    dbs,
    { isBlacklisted: async () => false } as any,
    { sendEmail: async () => undefined } as any,
  );
  posHub = new PosHubService(dbs);
  ingest = jest.spyOn(posHub, "ingest").mockResolvedValue({ received: 1, bellNote: null } as any);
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
      { provide: PosHubService, useValue: posHub },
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
  for (const [k, v] of [["JWT_SECRET", saved.jwt], [ENV, saved.env]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(() => {
  db.tables.pos_webhook_keys.length = 0;
  (keys as any).cache.clear();
  ingest.mockClear();
  delete process.env[ENV];
});

async function mint(who: Who, house = HOUSE_A) {
  const res = await fetch(`${base}/pos-hub/keys/${house}`, {
    method: "POST",
    headers: { authorization: `Bearer ${tokenFor(who)}` },
  });
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null };
}
async function post(path: string, signature: string, body = CHECK) {
  const res = await fetch(`${base}/pos-hub/webhook/generic_webhook/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-pos-hub-signature": signature },
    body,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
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

  // The guard admits owner and manager (ADR 0164 keeps @Roles("owner") out of
  // the gateway); the manager's 403 above is the handler's own owner check.
  it("the route declares RolesGuard and @Roles(owner, manager)", () => {
    const fn = (PosHubController.prototype as any).mintKey;
    expect(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, fn)).toEqual(["owner", "manager"]);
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

  it("[REVERT-FAILS] a second mint rotates: the old key stops at once, the new one signs", async () => {
    const first = (await mint("owner")).body.secret;
    expect((await post(HOUSE_A, sign(first, HOUSE_A))).status).toBe(201);
    const second = await mint("owner");
    expect(second.body.rotated).toBe(true);
    expect(second.body.secret).not.toBe(first);
    expect(db.tables.pos_webhook_keys).toHaveLength(1);
    expect(db.tables.pos_webhook_keys[0].rotated_at).toEqual(expect.any(String));
    expect((await post(HOUSE_A, sign(first, HOUSE_A))).status).toBe(401);
    expect((await post(HOUSE_A, sign(second.body.secret, HOUSE_A))).status).toBe(201);
  });
});

describe("the owner reads whether a key exists, never the key", () => {
  const read = async (who: Who) => {
    const res = await fetch(`${base}/pos-hub/keys/${HOUSE_A}`, { headers: { authorization: `Bearer ${tokenFor(who)}` } });
    return { status: res.status, text: await res.text() };
  };
  it("[REVERT-FAILS] manager 403; owner reads exists false, then true with no secret in the body", async () => {
    expect((await read("manager")).status).toBe(403);
    expect(JSON.parse((await read("owner")).text)).toMatchObject({ exists: false });
    const { secret } = (await mint("owner")).body;
    const after = await read("owner");
    expect(after.status).toBe(200);
    expect(JSON.parse(after.text)).toMatchObject({ exists: true, provider: "generic_webhook", rotatedAt: null });
    expect(after.text).not.toContain(secret);
    expect(after.text).not.toContain("v1.");
  });
});

describe("the house's key is the first rung", () => {
  it("[REVERT-FAILS] with a house key, the provider-wide env key no longer signs that house", async () => {
    process.env[ENV] = "env-secret";
    const { secret } = (await mint("owner")).body;
    expect((await post(HOUSE_A, sign("env-secret", HOUSE_A))).status).toBe(401);
    expect((await post(HOUSE_A, sign(secret, HOUSE_A))).status).toBe(201);
    // A house without its own key is still keyed by the env rungs.
    expect((await post(HOUSE_C, sign("env-secret", HOUSE_C))).status).toBe(201);
  });

  it("[REVERT-FAILS] the same house spelled another way is refused, not signed by the env key", async () => {
    process.env[ENV] = "env-secret";
    await mint("owner");
    const bare = HOUSE_A.replace(/-/g, "");
    for (const spelled of [bare, `{${HOUSE_A}}`, HOUSE_A.toUpperCase()]) {
      expect((await post(encodeURIComponent(spelled), sign("env-secret", spelled))).status).toBe(401);
      expect((await post(`${encodeURIComponent(spelled)}/dry-run`, signDry("env-secret", spelled))).status).toBe(401);
    }
    expect(ingest).not.toHaveBeenCalled();
  });

  it("house A's key does not sign house C's door", async () => {
    const { secret } = (await mint("owner")).body;
    expect((await post(HOUSE_C, sign(secret, HOUSE_C))).status).toBe(401);
    expect(ingest).not.toHaveBeenCalled();
  });

  it("a key that cannot be read shuts the door, even with an env key set", async () => {
    process.env[ENV] = "env-secret";
    await mint("owner");
    db.tables.pos_webhook_keys[0].secret_enc = "v1.broken.broken.broken";
    (keys as any).cache.clear();
    expect((await post(HOUSE_A, sign("env-secret", HOUSE_A))).status).toBe(401);
  });
});

describe("the dry run reads and writes nothing", () => {
  it("[REVERT-FAILS] answers checks, lines, linked, unlinked; no check is ingested, no row written", async () => {
    const { secret } = (await mint("owner")).body;
    const before = db.ops.length;
    const res = await post(`${HOUSE_A}/dry-run`, signDry(secret, HOUSE_A));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ checks: 1, lines: 2, linked: 1, unlinked: 1, unlinkedItems: ["Unlinked Spritz"], wrote: false });
    expect(ingest).not.toHaveBeenCalled();
    const writes = db.ops.slice(before).filter((o) => o.op !== "select");
    expect(writes).toEqual([]);
  });

  it("[REVERT-FAILS] a captured dry-run signature is not a write signature, nor the reverse", async () => {
    const { secret } = (await mint("owner")).body;
    expect((await post(HOUSE_A, signDry(secret, HOUSE_A))).status).toBe(401);
    expect(ingest).not.toHaveBeenCalled();
    expect((await post(`${HOUSE_A}/dry-run`, sign(secret, HOUSE_A))).status).toBe(401);
  });

  it("[REVERT-FAILS] the legacy process-wide key never opens the test route", async () => {
    process.env.POS_HUB_WEBHOOK_SECRET = "legacy-secret";
    try {
      const raw = crypto.createHmac("sha256", "legacy-secret").update(CHECK).digest("hex");
      expect((await post(`${HOUSE_A}/dry-run`, raw)).status).toBe(401);
      expect((await post(HOUSE_A, raw)).status).toBe(201);
    } finally {
      delete process.env.POS_HUB_WEBHOOK_SECRET;
    }
  });

  it("an unsigned dry run is refused", async () => {
    await mint("owner");
    expect((await post(`${HOUSE_A}/dry-run`, "00")).status).toBe(401);
  });
});

describe("an unsigned or malformed request costs no key read, and the cache is bounded", () => {
  it("[REVERT-FAILS] no signature, a non-UUID house, or another provider never reads pos_webhook_keys", async () => {
    const read = jest.spyOn(keys, "houseKey");
    try {
      const noSig = await fetch(`${base}/pos-hub/webhook/generic_webhook/${HOUSE_A}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: CHECK,
      });
      expect(noSig.status).toBe(401);
      expect((await post("not-a-uuid", "00")).status).toBe(401);
      const other = await fetch(`${base}/pos-hub/webhook/toast/${HOUSE_A}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-pos-hub-signature": "00" },
        body: CHECK,
      });
      expect(other.status).toBe(401);
      expect(read).not.toHaveBeenCalled();
      expect((await post(HOUSE_A, "00")).status).toBe(401);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });

  it("[REVERT-FAILS] 700 distinct houses leave at most 500 held", async () => {
    for (let i = 0; i < 700; i += 1) await keys.houseKey(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect((keys as any).cache.size).toBeLessThanOrEqual(500);
  });
});

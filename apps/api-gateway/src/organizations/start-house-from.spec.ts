/**
 * Walk r113 W8: "a manager's start-from answers 401 'Unauthorized'".
 *
 * Run over the whole request path, as `pos-mapping-writes-need-a-manager.spec.ts`
 * does: the real controller and its class `JwtAuthGuard` (passport over a
 * signed token, `JwtStrategy`, `AuthService.validateJwtPayload` reading the
 * access row, tenant match, verified email, a chosen house), then the real
 * `StartHouseFromService` over a stub database. Only the copy RPC is a fake.
 *
 * What it shows (r114-4): a manager holding a LIVE session reaches the service
 * and is refused 403 in the house's words ("Only an owner of the
 * organisation..."), before anything is copied. Guard order cannot produce a
 * bare 401 for them: every refusal past passport carries words. The bare
 * "Unauthorized" the walk saw is passport's answer to a token it cannot use,
 * which this pins too: the 15-minute access token from a sign-in earlier in the
 * walk, or none. In the app the client refreshes on 401 before it ever says it.
 *
 * [REVERT-FAILS]: fails if the organisation-owner check is dropped (the
 * manager's copy would run) or answers without words.
 */
import "reflect-metadata";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { JwtService } from "@nestjs/jwt";
import { AddressInfo } from "net";
import { AuthService } from "../auth/auth.service";
import { JwtStrategy } from "../auth/strategies/jwt.strategy";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { TokenBlacklistService } from "../auth/services/token-blacklist.service";
import { DatabaseService } from "../database/database.service";
import { asDatabaseService, makeStubDb } from "../team/testing/supabase-stub";
import { OrganizationsController } from "./organizations.controller";
import { OrganizationsService } from "./organizations.service";
import { StartHouseFromService } from "./start-house-from.service";

const SECRET = "test-secret-for-start-house-from";
const ORG = "99999999-9999-4999-8999-999999999999";
const NEW = "11111111-1111-4111-8111-111111111111";
const SRC = "22222222-2222-4222-8222-222222222222";
const OWNER = "33333333-3333-4333-8333-333333333333";
const MANAGER = "44444444-4444-4444-8444-444444444444";
const ANSWER = { goods: 14, menus: 0, menuLines: 0, linesWithoutGood: 0, vendors: 1, pricesCopied: true, pricesLeftUnset: false };

const rpc = jest.fn(async () => ({ data: ANSWER, error: null }));
let app: INestApplication;
let base: string;
const jwt = new JwtService({ secret: SECRET });
const tokenFor = (userId: string, role: string, opts: { expiresIn?: number } = {}) =>
  jwt.sign({ sub: userId, email: `${role}@house.test`, role, restaurantId: SRC }, opts);
const ORIGINAL_SECRET = process.env.JWT_SECRET;

beforeAll(async () => {
  process.env.JWT_SECRET = SECRET;
  const db = makeStubDb({
    restaurants: [
      { id: NEW, organization_id: ORG },
      { id: SRC, organization_id: ORG },
    ],
    organization_members: [
      { user_id: OWNER, organization_id: ORG, role: "owner" },
      { user_id: MANAGER, organization_id: ORG, role: "member" },
    ],
    users: [
      { user_id: OWNER, email: "owner@house.test", name: "o", role: "owner", restaurant_id: SRC, email_verified: true },
      { user_id: MANAGER, email: "manager@house.test", name: "m", role: "manager", restaurant_id: SRC, email_verified: true },
    ],
    user_restaurant_access: [
      { user_id: OWNER, restaurant_id: SRC, role: "owner", is_active: true },
      { user_id: OWNER, restaurant_id: NEW, role: "owner", is_active: true },
      { user_id: MANAGER, restaurant_id: SRC, role: "manager", is_active: true },
    ],
  });
  (db.supabase as any).rpc = rpc;
  const auth = new AuthService(
    new JwtService({}),
    { get: (k: string) => (k === "JWT_SECRET" ? SECRET : undefined) } as any,
    asDatabaseService(db),
    { isBlacklisted: async () => false } as any,
    { sendEmail: async () => undefined } as any,
  );
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
    controllers: [OrganizationsController],
    providers: [
      JwtAuthGuard,
      JwtStrategy,
      StartHouseFromService,
      { provide: AuthService, useValue: auth },
      { provide: TokenBlacklistService, useValue: { isBlacklisted: async () => false } },
      { provide: DatabaseService, useValue: asDatabaseService(db) },
      { provide: OrganizationsService, useValue: {} },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address() as AddressInfo;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await app?.close();
  if (ORIGINAL_SECRET === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = ORIGINAL_SECRET;
});

beforeEach(() => rpc.mockClear());

async function startFrom(token?: string) {
  const res = await fetch(`${base}/organizations/locations/${NEW}/start-from/${SRC}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, body: (await res.json()) as { message?: unknown } };
}

describe("start-from over the whole request path (walk r113 W8)", () => {
  it("a manager with a live session is refused 403 in words, and nothing is copied", async () => {
    const { status, body } = await startFrom(tokenFor(MANAGER, "manager"));
    expect(status).toBe(403);
    expect(body.message).toBe("Only an owner of the organisation can start a new house from another.");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("the organisation's owner, who owns the source house, starts the copy as themself", async () => {
    const { status, body } = await startFrom(tokenFor(OWNER, "owner"));
    expect(status).toBe(201);
    expect(body).toEqual(ANSWER);
    expect(rpc).toHaveBeenCalledWith("start_house_from", { p_target: NEW, p_source: SRC, p_actor: OWNER });
  });

  it("the bare 401 'Unauthorized' is a token passport cannot use: expired, or none", async () => {
    const expired = await startFrom(tokenFor(MANAGER, "manager", { expiresIn: -60 }));
    expect(expired.status).toBe(401);
    expect(expired.body.message).toBe("Unauthorized");
    const none = await startFrom();
    expect(none.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});

/**
 * `GET /procurement/documents/:id/price-moves` is an owner's or a manager's
 * read, refused on the server (PR 2981 seam gate, 2026-12-04).
 *
 * WHY THIS EXISTS
 * ---------------
 * The route answers, for every mapped line on a paper, the good's printed
 * price per bottle on the house's newest OTHER verified paper next to this
 * paper's (r108 g15, `last-printed-prices.ts`; before r108 it was the good's
 * landed lot cost). Either way it is the house's money. It carried only the class-level `JwtAuthGuard`, which checks the house and
 * never the role, and both web callers (the receipts money card and the
 * embedded document sheet) asked for it whatever the role. Any staff login of
 * the house could read the house's buying prices through it.
 *
 * Everything on the request path is real: `DocumentsController` and its
 * decorators, `JwtAuthGuard`, passport verifying a token signed with
 * @nestjs/jwt, `JwtStrategy`, `RolesGuard`, `AuthService.validateJwtPayload`
 * reading the caller's access row, and the handler itself reading a
 * filter-honouring stub database. So an admitted call is the handler's own
 * answer, and a refused one is a call that never read a paper or a line. The
 * one read the generic stub cannot model (the earlier papers with their lines
 * embedded) is answered by `withPriceBasis` below, from fixture rows, with the
 * house, the paper and the goods filters honoured.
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
import { AuthService } from "../../auth/auth.service";
import { JwtStrategy } from "../../auth/strategies/jwt.strategy";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { ROLES_KEY } from "../../auth/decorators/roles.decorator";
import { TokenBlacklistService } from "../../auth/services/token-blacklist.service";
import { DatabaseService } from "../../database/database.service";
import {
  asDatabaseService,
  makeStubDb,
  StubDb,
} from "../../team/testing/supabase-stub";
import { DocumentsController } from "./documents.controller";
import { DocumentIntakeService } from "./document-intake.service";
import { CanonicalDocumentService } from "../canonical/canonical-document.service";
import { DeliverySpineService } from "../canonical/delivery-spine.service";
import { DocumentCorrectionService } from "../canonical/document-correction.service";
import { CatalogIngestService } from "../../distributor-feed/catalog-ingest.service";
import { OrganizationsService } from "../../organizations/organizations.service";
import { DeliveryService } from "../canonical/delivery.service";
import { DeliveryStockService } from "../canonical/delivery-stock.service";
import { LineMappingService } from "../canonical/line-mapping.service";
import { SealChallengeService } from "../../common/seal/seal-challenge.service";

const SECRET = "test-secret-for-price-moves-needs-a-manager";
const HOUSE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HOUSE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DOC = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const GOOD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const EARLIER = "dddddddd-dddd-4ddd-8ddd-000000000001";
const ELSEWHERE = "dddddddd-dddd-4ddd-8ddd-00000000000b";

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

/** The tables the handler reads. Any op on one of them means it ran. */
const HANDLER_TABLES = [
  "procurement_documents",
  "restaurants",
  "procurement_document_lines",
  "document_corrections",
  "inventory_lots",
];

/** The basis read's columns hold this embed (last-printed-prices.ts). */
const BASIS_EMBED = "procurement_document_lines!inner(";

/**
 * Verified papers the basis read may answer from. House B's paper comes first
 * and is cheaper, so a basis read that dropped both house filters (the
 * paper's and the embedded line's) would say "was 1.00", never "was 10.00".
 */
const EARLIER_PAPERS = [
  {
    id: ELSEWHERE,
    restaurant_id: HOUSE_B,
    status: "verified",
    currency: "USD",
    verified_at: "2026-11-02T00:00:00Z",
    doc_date: "2026-11-02",
    provider_id: "vendor-b",
    procurement_document_lines: [
      { inventory_id: GOOD, restaurant_id: HOUSE_B, line_total: 1, qty: 1, uom: "bottle" },
    ],
  },
  {
    id: EARLIER,
    restaurant_id: HOUSE_A,
    status: "verified",
    currency: "USD",
    verified_at: "2026-11-01T00:00:00Z",
    doc_date: "2026-11-01",
    provider_id: "vendor-a",
    procurement_document_lines: [
      { inventory_id: GOOD, restaurant_id: HOUSE_A, line_total: 10, qty: 1, uom: "bottle" },
    ],
  },
];

/**
 * `readLastPrintedPrices` reads earlier papers with their lines embedded and
 * filtered (`!inner`, `not in`), which the generic stub does not model. That
 * one read is answered here, recorded in `db.ops` like any other, honouring
 * what a gate test depends on: the house, "never this paper", "verified", the
 * money, and the goods asked for. Every other read stays the generic stub's.
 */
function withPriceBasis(db: StubDb): StubDb {
  const plain = db.supabase.from.bind(db.supabase);
  db.supabase.from = (table: string) => {
    const builder = plain(table);
    if (table !== "procurement_documents") return builder;
    const select = builder.select.bind(builder);
    builder.select = (columns?: string, opts?: unknown) =>
      columns?.includes(BASIS_EMBED) ? basisRead(db, columns) : select(columns, opts);
    return builder;
  };
  return db;
}

function basisRead(db: StubDb, columns: string) {
  const top: [string, string, unknown][] = [];
  const lines: [string, string, unknown][] = [];
  let limit = Infinity;
  const chain: any = {};
  for (const op of ["eq", "neq", "ilike", "in", "gt", "gte", "lt", "not", "or"]) {
    chain[op] = (column: string, a?: unknown, b?: unknown) => {
      const v = op === "not" ? [a, b] : a;
      (column.startsWith("procurement_document_lines.") ? lines : top).push([op, column, v]);
      return chain;
    };
  }
  chain.order = () => chain;
  chain.limit = (n: number) => ((limit = n), chain);
  const holds = (row: Record<string, any>, [op, col, v]: [string, string, any]) => {
    const x = row[col.replace("procurement_document_lines.", "")];
    if (op === "eq") return x === v;
    if (op === "neq") return x !== v;
    if (op === "ilike") return String(x).toLowerCase() === String(v).toLowerCase();
    if (op === "in") return (v as unknown[]).includes(x);
    if (op === "gt") return Number(x) > Number(v);
    return true; // gte/lt/not/or narrow further; this fixture never needs them.
  };
  chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
    db.ops.push({ table: "procurement_documents", op: "select", filters: [], columns });
    const data = EARLIER_PAPERS.filter((p) => top.every((f) => holds(p, f)))
      .map((p) => ({
        ...p,
        procurement_document_lines: p.procurement_document_lines.filter((l) =>
          lines.every((f) => holds(l, f)),
        ),
      }))
      .filter((p) => p.procurement_document_lines.length > 0)
      .slice(0, limit);
    return Promise.resolve({ data, error: null }).then(res, rej);
  };
  return chain;
}

function world(): StubDb {
  return withPriceBasis(makeStubDb({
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
    restaurants: [{ id: HOUSE_A, currency: "USD" }],
    procurement_documents: [
      { id: DOC, restaurant_id: HOUSE_A, currency: "USD", status: "pending_review" },
    ],
    procurement_document_lines: [
      {
        id: "line-1",
        document_id: DOC,
        restaurant_id: HOUSE_A,
        line_no: 1,
        description: "Albariño 2022",
        uom: "bottle",
        unit_price: 11.8,
        line_total: 11.8,
        qty: 1,
        inventory_id: GOOD,
      },
    ],
  }));
}

let app: INestApplication;
let base: string;
let db: StubDb;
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
  db = world();
  const auth = new AuthService(
    new JwtService({}),
    { get: (k: string) => (k === "JWT_SECRET" ? SECRET : undefined) } as any,
    asDatabaseService(db),
    { isBlacklisted: async () => false } as any,
    { sendEmail: async () => undefined } as any,
  );
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
    controllers: [DocumentsController],
    providers: [
      JwtAuthGuard,
      JwtStrategy,
      { provide: AuthService, useValue: auth },
      {
        provide: TokenBlacklistService,
        useValue: { isBlacklisted: async () => false },
      },
      { provide: DatabaseService, useValue: asDatabaseService(db) },
      { provide: DocumentIntakeService, useValue: {} },
      { provide: CanonicalDocumentService, useValue: {} },
      { provide: DeliverySpineService, useValue: {} },
      { provide: DocumentCorrectionService, useValue: {} },
      { provide: CatalogIngestService, useValue: {} },
      { provide: OrganizationsService, useValue: {} },
      { provide: DeliveryService, useValue: {} },
      { provide: DeliveryStockService, useValue: {} },
      { provide: LineMappingService, useValue: {} },
      { provide: SealChallengeService, useValue: {} },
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
  db.ops.length = 0;
});

async function priceMoves(who: Who) {
  const res = await fetch(
    `${base}/procurement/documents/${DOC}/price-moves`,
    { headers: { authorization: `Bearer ${tokenFor(who)}` } },
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** Every read the handler made (the auth path's own reads are left out). */
const handlerReads = () =>
  db.ops.filter((op) => HANDLER_TABLES.includes(op.table)).map((op) => op.table);

describe("price moves are refused to anyone who does not hold the house's money", () => {
  it.each(["staff", "unroled", "demoted"] as const)(
    "[REVERT-FAILS] %s: 403 from RolesGuard, and no paper or line is read",
    async (who) => {
      const res = await priceMoves(who);
      expect(res.status).toBe(403);
      expect(res.body?.message).toBe("Forbidden resource");
      expect(JSON.stringify(res.body)).not.toContain("10.00");
      expect(handlerReads()).toEqual([]);
    },
  );

  it("an owner of another house passes the role gate but is told the paper is not theirs", async () => {
    // The house is the token's, never the request's: house B's owner holds
    // money at house B, so RolesGuard admits them, and the handler scopes the
    // paper to house B and answers 404 in words before any line is read.
    const res = await priceMoves("ownerOfB");
    expect(res.status).toBe(404);
    expect(res.body?.message).toMatch(/not one of this house's/);
    expect(handlerReads()).toEqual(["procurement_documents"]);
  });
});

describe.each(["owner", "manager"] as const)("as %s of the house", (who) => {
  it("reads the price move, answered by the handler from this house's last other verified paper", async () => {
    const res = await priceMoves(who);
    expect(res.status).toBe(200);
    expect(res.body.lines[0]).toMatchObject({
      compared: true,
      moved: true,
      sentence: "was 10.00, now 11.80, up 18 percent",
    });
    expect(handlerReads()).toContain("procurement_document_lines");
    const basis = db.ops.filter(
      (op) => op.table === "procurement_documents" && op.columns?.includes(BASIS_EMBED),
    );
    expect(basis.length).toBeGreaterThan(0);
  });
});

describe("the route declares the gate itself", () => {
  it("[REVERT-FAILS] priceMoves carries RolesGuard and @Roles(owner, manager)", () => {
    const fn = (DocumentsController.prototype as unknown as Record<string, object>)
      .priceMoves;
    expect(typeof fn).toBe("function");
    expect(Reflect.getMetadata(GUARDS_METADATA, fn) ?? []).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, fn)).toEqual(["owner", "manager"]);
  });
});

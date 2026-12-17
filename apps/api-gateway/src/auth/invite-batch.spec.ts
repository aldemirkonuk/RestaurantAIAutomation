import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  ValidationPipe,
} from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { AuthService } from "./auth.service";
import { InviteBatchDto } from "./dto/invite-batch.dto";
import { asDatabaseService, makeStubDb } from "../team/testing/supabase-stub";

/**
 * `POST /auth/invite/batch` (onboarding-r113-g2): several people from /house
 * at once. Same guards as `POST /auth/invite` (route-access.expected.json);
 * the house is checked against the caller's membership as `generateInvite`
 * reads it; ADR 0162 applies per line through `generateInvite` itself; each
 * line answers on its own. Run over the filter-honouring stub, so the real
 * `generateInvite` writes the invites this spec counts.
 */

type Row = Record<string, any>;
const ME = "user-1";
const HOUSE = "house-1";
const OTHER_HOUSE = "house-2";

function makeService(seed: {
  access?: Row[];
  users?: Row[];
  errors?: Record<string, { message: string }>;
}) {
  const db = makeStubDb(
    {
      user_restaurant_access: seed.access ?? [],
      users: seed.users ?? [],
      restaurants: [
        { id: HOUSE, organization_id: "org-1" },
        { id: OTHER_HOUSE, organization_id: "org-2" },
      ],
      organization_invites: [],
      user_onboarding_progress: [],
    },
    seed.errors ?? {},
  );
  const svc = new AuthService(
    { sign: () => "tok", signAsync: async () => "tok" } as any,
    { get: () => undefined } as any,
    asDatabaseService(db),
    { isBlacklisted: async () => false, blacklist: async () => undefined } as any,
    { sendEmail: async () => undefined } as any,
  );
  (svc as any).ensureTeamMemberForInvite = jest.fn().mockResolvedValue(undefined);
  const mailed = jest.fn().mockResolvedValue("sent");
  (svc as any).sendInviteEmail = mailed;
  const written = () => db.tables.organization_invites as Row[];
  return { svc, written, mailed };
}

const iAm = (role: string, house = HOUSE): Row[] => [
  { user_id: ME, restaurant_id: house, role, is_active: true },
];

describe("POST /auth/invite/batch", () => {
  it("a manager inviting an owner is refused on that line while the others send", async () => {
    const { svc, written } = makeService({ access: iAm("manager") });
    const { results } = await svc.generateInviteBatch(ME, HOUSE, [
      { email: "a@x.com", role: "staff" },
      { email: "boss@x.com", role: "owner" },
      { email: "c@x.com", role: "manager" },
    ]);
    expect(results.map((r) => r.status)).toEqual(["invited", "refused", "invited"]);
    expect((results[1] as any).reason).toContain("As manager of this house");
    expect(written().map((i) => [i.target_email, i.role])).toEqual([
      ["a@x.com", "staff"],
      ["c@x.com", "manager"],
    ]);
  });

  it("each sent line carries its own single-use link", async () => {
    const { svc } = makeService({ access: iAm("owner") });
    const { results } = await svc.generateInviteBatch(ME, HOUSE, [
      { email: "a@x.com", role: "staff" },
      { role: "staff" },
    ]);
    const codes = results.map((r: any) => r.code);
    expect(new Set(codes).size).toBe(2);
    expect((results[0] as any).inviteUrl).toMatch(/\/invite\/[A-Z2-9]{8}$/);
    expect(results[1]).toMatchObject({ status: "invited", email: null });
  });

  it("refuses a house the caller holds no role in (403), writing nothing", async () => {
    const { svc, written } = makeService({ access: iAm("owner", OTHER_HOUSE) });
    await expect(
      svc.generateInviteBatch(ME, HOUSE, [{ email: "a@x.com", role: "staff" }]),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(written()).toEqual([]);
  });

  it("refuses more than 20, and none", async () => {
    const { svc, written } = makeService({ access: iAm("owner") });
    const many = Array.from({ length: 21 }, (_, i) => ({ email: `p${i}@x.com`, role: "staff" }));
    await expect(svc.generateInviteBatch(ME, HOUSE, many)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.generateInviteBatch(ME, HOUSE, [])).rejects.toBeInstanceOf(BadRequestException);
    expect(written()).toEqual([]);
  });

  it("the DTO itself refuses 21 people and a role it does not know", async () => {
    const many = Array.from({ length: 21 }, () => ({ role: "staff" }));
    const tooMany = await validate(plainToInstance(InviteBatchDto, { restaurantId: HOUSE, people: many }));
    expect(tooMany.map((e) => e.property)).toEqual(["people"]);
    const badRole = await validate(
      plainToInstance(InviteBatchDto, { restaurantId: HOUSE, people: [{ role: "superuser" }] }),
    );
    expect(badRole.map((e) => e.property)).toEqual(["people"]);
  });

  it("one bad address is named by its index, people.N.email, which the web maps to line N+1 (r114-2)", async () => {
    // The global pipe's options (main.ts). The web never prints this path; it
    // reads N from it and says "Line N+1 is not an email address."
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const body = {
      restaurantId: HOUSE,
      people: [{ email: "a@x.com", role: "staff" }, { role: "staff" }, { email: "chef@kitchen", role: "staff" }],
    };
    const refusal = await pipe
      .transform(body, { type: "body", metatype: InviteBatchDto })
      .then(() => null, (e: BadRequestException) => e.getResponse() as { message: string[] });
    expect(refusal?.message).toEqual(["people.2.email must be an email"]);
  });

  it("a duplicate address in one batch is sent once, whatever its case", async () => {
    const { svc, written, mailed } = makeService({ access: iAm("owner") });
    const { results } = await svc.generateInviteBatch(ME, HOUSE, [
      { email: "a@x.com", role: "staff" },
      { email: " A@X.com ", role: "manager" },
    ]);
    expect(results[1]).toMatchObject({ status: "duplicate", sameAsLine: 0 });
    expect(written()).toHaveLength(1);
    expect(mailed).toHaveBeenCalledTimes(1);
  });

  it("a first line that was refused does not make the next line a duplicate", async () => {
    const { svc, written } = makeService({ access: iAm("manager") });
    const { results } = await svc.generateInviteBatch(ME, HOUSE, [
      { email: "a@x.com", role: "owner" },
      { email: "a@x.com", role: "staff" },
      { email: "a@x.com", role: "manager" },
    ]);
    expect(results.map((r) => r.status)).toEqual(["refused", "invited", "duplicate"]);
    expect(results[2]).toMatchObject({ sameAsLine: 1 });
    expect(written().map((i) => [i.target_email, i.role])).toEqual([["a@x.com", "staff"]]);
  });

  it("an address already in the house is reported, not invited", async () => {
    const { svc, written } = makeService({
      access: [...iAm("owner"), { user_id: "u-2", restaurant_id: HOUSE, role: "staff", is_active: true }],
      users: [
        { user_id: "u-2", email: "Here@x.com", restaurant_id: OTHER_HOUSE },
        { user_id: "u-3", email: "setup@x.com", restaurant_id: HOUSE },
        { user_id: "u-4", email: "left@x.com", restaurant_id: OTHER_HOUSE },
      ],
    });
    const { results } = await svc.generateInviteBatch(ME, HOUSE, [
      { email: "here@x.com", role: "staff" },
      { email: "setup@x.com", role: "staff" },
      { email: "left@x.com", role: "staff" },
    ]);
    expect(results.map((r) => r.status)).toEqual(["already_member", "already_member", "invited"]);
    expect(written().map((i) => i.target_email)).toEqual(["left@x.com"]);
  });

  it("an unreadable member list sends nothing (503)", async () => {
    const { svc, written } = makeService({
      access: iAm("owner"),
      errors: { "users:select": { message: "down" } },
    });
    await expect(
      svc.generateInviteBatch(ME, HOUSE, [{ email: "a@x.com", role: "staff" }]),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(written()).toEqual([]);
  });

  it("staff of the house: every line is refused and nothing written (RolesGuard refuses them at the route first)", async () => {
    const { svc, written } = makeService({ access: iAm("staff") });
    const { results } = await svc.generateInviteBatch(ME, HOUSE, [{ email: "a@x.com", role: "staff" }]);
    expect(results[0].status).toBe("refused");
    expect(written()).toEqual([]);
  });
});

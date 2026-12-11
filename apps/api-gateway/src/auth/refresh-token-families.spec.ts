import "reflect-metadata";
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcrypt";
import * as crypto from "crypto";
import { AuthService, JwtPayload } from "./auth.service";
import { SESSION_ENDED } from "./session-version";
import { TokenBlacklistService } from "./services/token-blacklist.service";
import {
  REFRESH_FAMILIES,
  REFRESH_REUSE_GRACE_SECONDS,
  SESSION_MAX_AGE_SECONDS,
} from "./refresh-families";
import { WebsocketGateway } from "../websocket/websocket.gateway";
import {
  asDatabaseService,
  makeStubDb,
  StubDb,
} from "../team/testing/supabase-stub";

/**
 * A refresh token belongs to one session, and a session ends (ADR 0406;
 * AC-01 and its red-team note, 2026-12-04).
 *
 * The real AuthService and a real JwtService (tokens are signed and decoded
 * as in production), over the filter-honouring stub, which stands in for
 * `auth_refresh_families`. Time is moved by editing the row, not the clock.
 */

const U = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SECRETS: Record<string, string> = {
  JWT_SECRET: "test-secret-for-refresh-families-spec",
  JWT_REFRESH_SECRET: "test-refresh-secret-for-refresh-families-spec",
};
const config = { get: (k: string) => SECRETS[k] } as any;
const PASSWORD = "a-password-1";
const HASH = bcrypt.hashSync(PASSWORD, 4);

function world(): StubDb {
  return makeStubDb({
    users: [
      {
        user_id: U,
        email: "p@house.test",
        name: "P",
        password_hash: HASH,
        role: "manager",
        restaurant_id: A,
        email_verified: true,
        session_version: 0,
      },
    ],
    user_restaurant_access: [
      { user_id: U, restaurant_id: A, role: "manager", is_active: true },
      { user_id: U, restaurant_id: B, role: "staff", is_active: true },
    ],
    restaurants: [
      { id: A, name: "Moda", city: "Istanbul" },
      { id: B, name: "Kadikoy", city: "Istanbul" },
    ],
    user_roles: [],
    [REFRESH_FAMILIES]: [],
  });
}

const jwt = new JwtService({});

/** A blacklist over an in-memory cache, so logout's write is observable. */
function memoryBlacklist(): TokenBlacklistService {
  const store = new Map<string, unknown>();
  return new TokenBlacklistService({
    get: async (k: string) => (store.get(k) as any) ?? null,
    set: async (k: string, v: unknown) => void store.set(k, v),
  } as any);
}

function service(db: StubDb, blacklist = memoryBlacklist()): AuthService {
  return new AuthService(jwt, config, asDatabaseService(db), blacklist, {
    sendEmail: async () => ({ success: true }),
  } as any);
}

const claims = (token: string) => jwt.decode(token) as JwtPayload;
const rows = (db: StubDb) => db.tables[REFRESH_FAMILIES];
const ago = (seconds: number) =>
  new Date(Date.now() - seconds * 1000).toISOString();

async function signIn(db: StubDb) {
  const pair = await service(db).login({
    email: "p@house.test",
    password: PASSWORD,
  });
  return pair;
}

/** A refresh token as the gateway signed them before ADR 0406. */
function legacyRefreshToken(authTime?: number): string {
  return jwt.sign(
    {
      sub: U,
      email: "p@house.test",
      role: "manager",
      restaurantId: A,
      sv: 0,
      ...(authTime !== undefined ? { auth_time: authTime } : {}),
    },
    { secret: SECRETS.JWT_REFRESH_SECRET, expiresIn: "7d" },
  );
}

async function refusedAsEnded(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e) => e,
  );
  expect(err).toBeInstanceOf(UnauthorizedException);
  expect((err as UnauthorizedException).getResponse()).toMatchObject({
    code: SESSION_ENDED,
  });
}

describe("a sign-in starts one session", () => {
  it("both tokens name its row; the refresh token carries the row's one-time id", async () => {
    const db = world();
    const pair = await signIn(db);
    const access = claims(pair.accessToken);
    const refresh = claims(pair.refreshToken);

    expect(rows(db)).toHaveLength(1);
    const row = rows(db)[0];
    expect(row.user_id).toBe(U);
    expect(access.fid).toBe(row.family_id);
    expect(refresh.fid).toBe(row.family_id);
    expect(refresh.jti).toBe(row.current_jti);
    expect(access.jti).toBeUndefined();
    // The 30-day limit runs from the sign-in (auth_time).
    expect(Date.parse(row.absolute_expires_at) / 1000).toBe(
      (access.auth_time as number) + SESSION_MAX_AGE_SECONDS,
    );
  });
});

describe("a refresh token is good for one use", () => {
  it("refreshing moves the session to a new id", async () => {
    const db = world();
    const first = await signIn(db);
    const second = await service(db).refreshAccessToken(first.refreshToken);

    expect(claims(second.refreshToken).fid).toBe(
      claims(first.refreshToken).fid,
    );
    expect(claims(second.refreshToken).jti).not.toBe(
      claims(first.refreshToken).jti,
    );
    expect(rows(db)[0].current_jti).toBe(claims(second.refreshToken).jti);
    expect(rows(db)[0].previous_jti).toBe(claims(first.refreshToken).jti);
  });

  it("a used token presented after the grace window revokes the whole session (reuse)", async () => {
    const db = world();
    const first = await signIn(db);
    const second = await service(db).refreshAccessToken(first.refreshToken);
    rows(db)[0].rotated_at = ago(REFRESH_REUSE_GRACE_SECONDS + 5);

    await refusedAsEnded(service(db).refreshAccessToken(first.refreshToken));
    expect(rows(db)[0].revoked_reason).toBe("reuse");
    // The newer token -- whoever holds it, person or thief -- is ended too.
    await refusedAsEnded(service(db).refreshAccessToken(second.refreshToken));
  });

  it("two requests racing on one token inside the grace window both succeed and agree", async () => {
    const db = world();
    const first = await signIn(db);
    const a = await service(db).refreshAccessToken(first.refreshToken);
    const b = await service(db).refreshAccessToken(first.refreshToken);

    expect(claims(b.refreshToken).jti).toBe(claims(a.refreshToken).jti);
    expect(rows(db)[0].revoked_at ?? null).toBeNull();
    // Whichever copy the device kept, the next refresh works.
    await expect(
      service(db).refreshAccessToken(b.refreshToken),
    ).resolves.toHaveProperty("accessToken");
  });

  it("a failed write uses nothing up and signs nothing (503)", async () => {
    const db = world();
    const first = await signIn(db);
    db.errors[`${REFRESH_FAMILIES}:update`] = { message: "down" };

    await expect(
      service(db).refreshAccessToken(first.refreshToken),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    delete db.errors[`${REFRESH_FAMILIES}:update`];
    expect(rows(db)[0].current_jti).toBe(claims(first.refreshToken).jti);
    await expect(
      service(db).refreshAccessToken(first.refreshToken),
    ).resolves.toHaveProperty("accessToken");
  });
});

describe("logout ends that session's refresh token, and only that session's", () => {
  it("the logged-out device cannot refresh; another device still can", async () => {
    const db = world();
    const phone = await signIn(db);
    const laptop = await signIn(db);

    await service(db).logout(U, phone.accessToken);

    await refusedAsEnded(service(db).refreshAccessToken(phone.refreshToken));
    const phoneRow = rows(db).find(
      (r) => r.family_id === claims(phone.refreshToken).fid,
    );
    expect(phoneRow?.revoked_reason).toBe("logout");
    await expect(
      service(db).refreshAccessToken(laptop.refreshToken),
    ).resolves.toHaveProperty("accessToken");
  });
});

describe("a session has an absolute end", () => {
  it("no refresh carries a session past 30 days from its sign-in", async () => {
    const db = world();
    const first = await signIn(db);
    rows(db)[0].absolute_expires_at = ago(1);

    await refusedAsEnded(service(db).refreshAccessToken(first.refreshToken));
    expect(rows(db)[0].revoked_reason).toBe("expired");
  });

  it("no token is signed to outlive the session", async () => {
    const db = world();
    const first = await signIn(db);
    const end = Math.floor(Date.now() / 1000) + 600;
    rows(db)[0].absolute_expires_at = new Date(end * 1000).toISOString();

    const next = await service(db).refreshAccessToken(first.refreshToken);
    expect(claims(next.refreshToken).exp).toBeLessThanOrEqual(end);
    expect(claims(next.accessToken).exp).toBeLessThanOrEqual(end);
  });

  it("an old chain whose sign-in is more than 30 days back is refused", async () => {
    const db = world();
    const signedIn =
      Math.floor(Date.now() / 1000) - SESSION_MAX_AGE_SECONDS - 60;
    await refusedAsEnded(
      service(db).refreshAccessToken(legacyRefreshToken(signedIn)),
    );
  });
});

describe("a refresh token signed before ADR 0406", () => {
  it("is adopted into a session once, keyed by its hash", async () => {
    const db = world();
    const token = legacyRefreshToken(Math.floor(Date.now() / 1000) - 60);
    const next = await service(db).refreshAccessToken(token);

    expect(rows(db)).toHaveLength(1);
    expect(rows(db)[0].legacy_token_sha256).toBe(
      crypto.createHash("sha256").update(token).digest("hex"),
    );
    expect(claims(next.refreshToken).fid).toBe(rows(db)[0].family_id);
  });

  it("presented again after the grace window, it is a reuse", async () => {
    const db = world();
    const token = legacyRefreshToken(Math.floor(Date.now() / 1000) - 60);
    await service(db).refreshAccessToken(token);
    rows(db)[0].created_at = ago(REFRESH_REUSE_GRACE_SECONDS + 5);

    await refusedAsEnded(service(db).refreshAccessToken(token));
    expect(rows(db)[0].revoked_reason).toBe("reuse");
  });
});

describe("a house switch stays in the same session", () => {
  it("the new refresh token carries the session's current id; no second session starts", async () => {
    const db = world();
    const pair = await signIn(db);
    const fid = claims(pair.accessToken).fid as string;

    const switched = await service(db).switchRestaurant(U, B, false, null, fid);

    expect(rows(db)).toHaveLength(1);
    expect(claims(switched.refreshToken).fid).toBe(fid);
    expect(claims(switched.refreshToken).jti).toBe(rows(db)[0].current_jti);
    expect(switched.restaurantId).toBe(B);
  });

  it("a logged-out session cannot be switched back to life", async () => {
    const db = world();
    const pair = await signIn(db);
    const fid = claims(pair.accessToken).fid as string;
    await service(db).logout(U, pair.accessToken);

    await refusedAsEnded(service(db).switchRestaurant(U, B, false, null, fid));
  });
});

describe("a password change ends every session row of the person", () => {
  it("revokes them all; the kept session is a new row", async () => {
    const db = world();
    const phone = await signIn(db);
    await signIn(db);

    const kept = await service(db).changePassword(U, PASSWORD, "a-new-pass-2", {
      restaurantId: A,
      devBypass: false,
      authTime: claims(phone.accessToken).auth_time ?? null,
    });

    const keptFid = claims(kept.refreshToken).fid;
    for (const row of rows(db)) {
      if (row.family_id === keptFid) expect(row.revoked_at ?? null).toBeNull();
      else expect(row.revoked_reason).toBe("password");
    }
    expect(rows(db)).toHaveLength(3);
  });
});

describe("a logged-out access token opens no socket", () => {
  it("the connect handshake checks the blacklist logout wrote", async () => {
    const db = world();
    const blacklist = memoryBlacklist();
    const pair = await signIn(db);
    await service(db, blacklist).logout(U, pair.accessToken);

    const gateway = new WebsocketGateway(
      jwt,
      config,
      asDatabaseService(db),
      blacklist,
    );
    const socket: any = {
      id: "s1",
      handshake: { auth: { token: pair.accessToken }, headers: {}, query: {} },
      emit: jest.fn(),
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    await gateway.handleConnection(socket);

    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it("a blacklist that cannot be read refuses the socket", async () => {
    const db = world();
    const pair = await signIn(db);
    const gateway = new WebsocketGateway(jwt, config, asDatabaseService(db), {
      isBlacklisted: async () => {
        throw new Error("redis down");
      },
    } as any);
    const socket: any = {
      id: "s2",
      handshake: { auth: { token: pair.accessToken }, headers: {}, query: {} },
      emit: jest.fn(),
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    await gateway.handleConnection(socket);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it("with no Redis, the session's row still refuses a logged-out token", async () => {
    // CacheService with no REDIS_URL: every write is dropped, every read is
    // empty -- the blacklist holds nothing.
    const noRedis = () =>
      new TokenBlacklistService({
        get: async () => null,
        set: async () => undefined,
      } as any);
    const db = world();
    const pair = await signIn(db);
    await service(db, noRedis()).logout(U, pair.accessToken);

    for (const blacklist of [noRedis(), undefined]) {
      const gateway = new WebsocketGateway(
        jwt,
        config,
        asDatabaseService(db),
        blacklist,
      );
      const socket: any = {
        id: "s4",
        handshake: { auth: { token: pair.accessToken }, headers: {}, query: {} },
        emit: jest.fn(),
        join: jest.fn(),
        disconnect: jest.fn(),
      };
      await gateway.handleConnection(socket);
      expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(socket.join).not.toHaveBeenCalled();
    }
  });

  it("a session past its 30-day limit opens no socket", async () => {
    const db = world();
    const pair = await signIn(db);
    rows(db)[0].absolute_expires_at = ago(1);
    const gateway = new WebsocketGateway(jwt, config, asDatabaseService(db));
    const socket: any = {
      id: "s5",
      handshake: { auth: { token: pair.accessToken }, headers: {}, query: {} },
      emit: jest.fn(),
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    await gateway.handleConnection(socket);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it("a session row that cannot be read refuses the socket", async () => {
    const db = world();
    const pair = await signIn(db);
    db.errors[`${REFRESH_FAMILIES}:select`] = { message: "down" };
    const gateway = new WebsocketGateway(
      jwt,
      config,
      asDatabaseService(db),
      memoryBlacklist(),
    );
    const socket: any = {
      id: "s6",
      handshake: { auth: { token: pair.accessToken }, headers: {}, query: {} },
      emit: jest.fn(),
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    await gateway.handleConnection(socket);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it("a live token still connects", async () => {
    const db = world();
    const pair = await signIn(db);
    const gateway = new WebsocketGateway(
      jwt,
      config,
      asDatabaseService(db),
      memoryBlacklist(),
    );
    const socket: any = {
      id: "s3",
      handshake: { auth: { token: pair.accessToken }, headers: {}, query: {} },
      emit: jest.fn(),
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    await gateway.handleConnection(socket);
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socket.join).toHaveBeenCalledWith(`user:${U}`);
  });
});

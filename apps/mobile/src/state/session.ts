import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import { clearPersistedQueries } from "@/lib/queryClient";
import { useFeedLocal } from "./feedLocal";
import { API_URL } from "@/config";
import {
  EMAIL_INDEX_KEY,
  LAST_HOUSE_KEY,
  SIGN_IN_DEVICES_KEY,
  foldEmail,
  forget,
  hintFor,
  indexEmail,
  parseEmailIndex,
  parseMemory,
  parseSignInDevices,
  remember,
  withSignInDevice,
  type EmailIndex,
  type HouseMemory,
} from "@/auth/houseChoice";

const ACCESS_KEY = "wineops_access_token";
const REFRESH_KEY = "wineops_refresh_token";
/** Who the stored tokens belong to, so an offline or expired open knows. */
const USER_KEY = "wineops_session_user";
const REQUEST_TIMEOUT_MS = 15_000;

/** A sign-in the server answered and refused; `status` picks the sentence. */
export class SignInError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The refresh got no verdict on the session: offline, timeout, 429 or 5xx. */
export class SessionUnreachableError extends Error {
  constructor(
    message = "Couldn't reach Mudavym. Check your connection and try again.",
  ) {
    super(message);
  }
}

export interface SessionUser {
  id: string;
  email: string;
  name?: string;
  /** The session's house, from `/auth/me`; undefined for a session in none. */
  restaurantId?: string;
  /** The role IN THAT HOUSE (ADR 0164), not the account-wide `users.role`. */
  role?: string;
  /**
   * From the `users.email_verified` column via `/auth/me`, never decoded from
   * the JWT — a token minted before verification still says false (OD-79,
   * `auth.service.ts:1588-1594`). `undefined` means "not asked yet"; only
   * `false` means "asked, and no".
   */
  emailVerified?: boolean;
}

interface SessionState {
  generation: number;
  status: "booting" | "signedOut" | "locked" | "signedIn";
  user: SessionUser | null;
  accessToken: string | null;
  /** Restore tokens from SecureStore at launch; lands in "locked" if found. */
  hydrate: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  /**
   * Adopt tokens minted by something other than `POST /auth/login`.
   *
   * `join`, `register/restaurant` and `verify-email` all return the same
   * `{ accessToken, refreshToken }` pair as login does, and before this
   * existed there was no way to accept it — so the phone could only ever
   * *sign in*, never *sign up*. Lands in `signedIn`, not `locked`: the user
   * proved who they are seconds ago by typing a password they just chose, and
   * demanding Face ID on top of that is a gate against nobody.
   *
   * `expectedGeneration` is the generation read BEFORE the request that minted
   * these tokens was sent, and it is required: a sign-out (or another sign-in)
   * since then means the tokens are dropped and this answers false. Screens do
   * not call this directly; they go through `requestThenAdopt`, which reads the
   * generation at the right moment (audit of PR #436, round 2, 2026-09-27).
   */
  adoptTokens: (
    accessToken: string,
    refreshToken: string | undefined,
    expectedGeneration: number,
  ) => Promise<boolean>;
  /**
   * Re-read `/auth/me`. Renews an expired access token first, and signs out
   * only when the server refuses the session.
   */
  refreshUser: () => Promise<void>;
  /**
   * Move the session into one of the person's houses, or choose one when it
   * names none (ADR 0164). True when the server issued it; false, with nothing
   * changed, when it refused.
   */
  chooseHouse: (houseId: string) => Promise<boolean>;
  /** Biometric gate passed — session becomes usable. */
  unlock: () => void;
  signOut: () => Promise<void>;
}

/**
 * Token writes and deletes run one at a time, in call order (audit of PR
 * #436, 2026-09-27). `signOut` bumps the generation synchronously and then
 * queues its delete, so a write that started before it is overwritten by the
 * delete, and a write that starts after it sees the new generation and does
 * nothing. Without the queue a sign-in or house switch resolving after sign-out
 * could leave valid tokens in SecureStore for the next launch to find.
 */
let tokenQueue: Promise<unknown> = Promise.resolve();
function onTokenQueue<T>(job: () => Promise<T>): Promise<T> {
  const run = tokenQueue.then(job, job);
  tokenQueue = run.catch(() => undefined);
  return run;
}

/**
 * Persist tokens only while the session is still `generation`; true if written.
 * `newSession` also drops the stored profile, so a crash before the new one is
 * read never leaves one person's name beside another's tokens.
 */
function persistTokens(
  currentGeneration: () => number,
  generation: number,
  accessToken: string,
  refreshToken?: string,
  newSession = false,
): Promise<boolean> {
  return onTokenQueue(async () => {
    if (currentGeneration() !== generation) return false;
    if (newSession) await SecureStore.deleteItemAsync(USER_KEY);
    await Promise.all([
      SecureStore.setItemAsync(ACCESS_KEY, accessToken),
      refreshToken
        ? SecureStore.setItemAsync(REFRESH_KEY, refreshToken)
        : Promise.resolve(),
    ]);
    return true;
  });
}

async function send(path: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`${API_URL}${path}`, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** The person, `"refused"` when the token is dead, or `null` when unread. */
async function fetchMe(
  accessToken: string,
): Promise<SessionUser | "refused" | null> {
  try {
    const res = await send("/auth/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 401) return "refused";
    if (!res.ok) return null;
    const body = await res.json();
    const u = body.user ?? body;
    return {
      id: u.id ?? u.userId,
      email: u.email,
      name: u.name ?? u.firstName ?? undefined,
      restaurantId: u.restaurantId ?? u.restaurant_id ?? undefined,
      role: u.role ?? undefined,
      emailVerified: u.emailVerified ?? u.email_verified ?? undefined,
    };
  } catch {
    return null;
  }
}

function parseUser(raw: string | null): SessionUser | null {
  try {
    const u = raw ? JSON.parse(raw) : null;
    return u && typeof u.id === "string" && typeof u.email === "string" ? u : null;
  } catch {
    return null;
  }
}

/** Keep the profile beside the tokens, unless the session has moved on. */
function persistUser(generation: number, user: SessionUser): Promise<void> {
  return onTokenQueue(async () => {
    if (useSession.getState().generation !== generation) return;
    await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)).catch(
      () => undefined,
    );
  });
}

type SessionEnd = (accessToken: string) => Promise<void>;
let beforeLogout: SessionEnd | null = null;

/**
 * Work the server must do while this session's token still works, on every
 * sign-out from every screen (the push registration). Never delays the local
 * sign-out, and holds the server logout for at most three seconds.
 */
export function onSessionEnd(job: SessionEnd): void {
  beforeLogout = job;
}

async function readMemory(): Promise<HouseMemory> {
  try {
    return parseMemory(await SecureStore.getItemAsync(LAST_HOUSE_KEY));
  } catch {
    return {};
  }
}

async function writeMemory(mem: HouseMemory): Promise<void> {
  try {
    await SecureStore.setItemAsync(LAST_HOUSE_KEY, JSON.stringify(mem));
  } catch {
    /* remember nothing; the person chooses next time */
  }
}

async function readEmailIndex(): Promise<EmailIndex> {
  try {
    return parseEmailIndex(await SecureStore.getItemAsync(EMAIL_INDEX_KEY));
  } catch {
    return {};
  }
}

async function readSignInDevices(): Promise<Record<string, string>> {
  try {
    return parseSignInDevices(await SecureStore.getItemAsync(SIGN_IN_DEVICES_KEY));
  } catch {
    return {};
  }
}

async function rememberSignInDevice(email: string, token: unknown): Promise<void> {
  if (typeof token !== "string" || !token) return;
  try {
    const all = await readSignInDevices();
    await SecureStore.setItemAsync(
      SIGN_IN_DEVICES_KEY,
      JSON.stringify(withSignInDevice(all, email, token)),
    );
  } catch {
    /* the next sign-in just sends none and shares the untrusted bucket */
  }
}

async function writeEmailIndex(index: EmailIndex): Promise<void> {
  try {
    await SecureStore.setItemAsync(EMAIL_INDEX_KEY, JSON.stringify(index));
  } catch {
    /* the next sign-in for this email just sends no hint */
  }
}

/**
 * Record that this person's session on this phone is in their current house,
 * and that this phone has seen their email sign in as them — so their NEXT
 * sign-in attempt can be given back only their own hint (parity fix, round 3,
 * 2026-09-19; mirrors the web's `storeSession` indexing the email alongside
 * the house, item 8).
 */
async function rememberSessionHouse(user: SessionUser | null): Promise<void> {
  if (!user?.id) return;
  await persistUser(useSession.getState().generation, user);
  if (!user.restaurantId) return;
  await writeMemory(remember(await readMemory(), user.id, user.restaurantId, Date.now()));
  if (user.email) {
    await writeEmailIndex(indexEmail(await readEmailIndex(), user.email, user.id));
  }
}

export const useSession = create<SessionState>((set, get) => ({
  generation: 0,
  status: "booting",
  user: null,
  accessToken: null,

  hydrate: async () => {
    const generation = get().generation;
    try {
      const [access, refresh, stored] = await Promise.all([
        SecureStore.getItemAsync(ACCESS_KEY),
        SecureStore.getItemAsync(REFRESH_KEY),
        SecureStore.getItemAsync(USER_KEY),
      ]);
      if (get().generation !== generation) return;
      if (!access && !refresh) {
        set({ status: "signedOut" });
        return;
      }
      // Tokens exist — require the biometric gate before showing data.
      set({
        accessToken: access ?? null,
        user: parseUser(stored),
        status: "locked",
      });
      // The profile loads behind the gate; the stored one is fine offline.
      // Opening the app counts as using this house on this phone (item 6,
      // 2026-09-19): `refreshUser` records it.
      void get().refreshUser();
    } catch {
      if (get().generation === generation) set({ status: "signedOut" });
    }
  },

  signIn: async (email, password) => {
    const generation = get().generation + 1;
    set({ generation });
    // `lastHouses`: this phone's memory of the house THIS email used on it.
    // The server lands a person with several houses in the one this phone
    // used within seven days, or answers with a session in no house, and the
    // Today tab then sends them to the chooser (ADR 0164). Only the entry for
    // the email being submitted is ever sent, never any other account this
    // phone remembers (parity fix, round 3, 2026-09-19; item 8 on the web).
    const [mem, index, devices] = await Promise.all([
      readMemory(),
      readEmailIndex(),
      readSignInDevices(),
    ]);
    const hint = hintFor(mem, index, email);
    // The known-device token this phone was given at its last sign-in for THIS
    // email: it earns the phone its own rate-limit bucket (QA round 19). Kept
    // across sign-out; never sent for another email.
    const signInDevice = devices[foldEmail(email)];
    const res = await send("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        lastHouses: hint ? [hint] : [],
        ...(signInDevice ? { signInDevice } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new SignInError(
        res.status,
        typeof body?.message === "string" ? body.message : "Sign-in failed.",
      );
    }
    const { accessToken, refreshToken, signInDevice: issued } = await res.json();
    await rememberSignInDevice(email, issued);
    const current = () => get().generation;
    if (!(await persistTokens(current, generation, accessToken, refreshToken, true))) return;
    const me = await fetchMe(accessToken);
    // An unread profile is not a failed sign-in; the layout keeps asking.
    const user = me === "refused" ? null : me;
    if (get().generation !== generation) return;
    clearPersistedQueries();
    useFeedLocal.setState({ hidden: {}, clearedThisSession: 0 });
    await rememberSessionHouse(user);
    set({ accessToken, user, status: "signedIn" });
  },

  adoptTokens: async (accessToken, refreshToken, expectedGeneration) => {
    // Every caller fetched these tokens under the generation it passes; a
    // sign-out or sign-in since then means the tokens are dropped.
    if (get().generation !== expectedGeneration) return false;
    const generation = get().generation + 1;
    set({ generation });
    const current = () => get().generation;
    if (!(await persistTokens(current, generation, accessToken, refreshToken, true))) {
      return false;
    }
    const me = await fetchMe(accessToken);
    // An unread profile is not a failed sign-in; the layout keeps asking.
    const user = me === "refused" ? null : me;
    if (get().generation !== generation) return false;
    clearPersistedQueries();
    useFeedLocal.setState({ hidden: {}, clearedThisSession: 0 });
    await rememberSessionHouse(user);
    set({ accessToken, user, status: "signedIn" });
    return true;
  },

  refreshUser: async () => {
    const generation = get().generation;
    const signedOut = () =>
      get().generation !== generation || get().status === "signedOut";
    if (signedOut()) return;
    try {
      let token = get().accessToken;
      let me = token ? await fetchMe(token) : "refused";
      if (me === "refused" && !signedOut()) {
        token = await refreshAccessToken();
        if (signedOut()) return;
        if (!token) {
          await get().signOut();
          return;
        }
        me = await fetchMe(token);
      }
      if (!me || me === "refused" || signedOut()) return;
      // A renewed token is the same session; a token for another one is not.
      if (get().accessToken !== token) return;
      set({ user: me });
      await rememberSessionHouse(me);
    } catch {
      /* unreachable: keep what is known */
    }
  },

  chooseHouse: async (houseId) => {
    const token = get().accessToken;
    if (!token) return false;
    // Captured BEFORE the fetch: `adoptTokens` bumps the generation only after
    // the response, so without this a sign-out during the switch would be
    // bumped past and the switched session would come back.
    const generation = get().generation;
    try {
      const res = await send("/auth/switch-restaurant", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ restaurantId: houseId }),
      });
      if (!res.ok) return false;
      const body = await res.json();
      if (!body?.accessToken || body.restaurantId !== houseId) return false;
      return await get().adoptTokens(
        body.accessToken,
        body.refreshToken,
        generation,
      );
    } catch {
      return false;
    }
  },

  unlock: () => {
    if (get().status === "locked") set({ status: "signedIn" });
  },

  signOut: async () => {
    const token = get().accessToken;
    set({
      generation: get().generation + 1,
      status: "signedOut",
      user: null,
      accessToken: null,
    });
    clearPersistedQueries();
    useFeedLocal.setState({ hidden: {}, clearedThisSession: 0 });
    // Best-effort server logout; local teardown always wins. The device's
    // refresh token is read BEFORE storage is cleared and sent in the body so
    // the gateway ends this device's 7-day session, not just the 15-minute
    // access token (QA round 18, R11-07). A failed read sends no body.
    const refreshToken = await onTokenQueue(async () => {
      let refreshToken: string | null = null;
      try {
        refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
      } catch {
        refreshToken = null;
      }
      await Promise.allSettled([
        SecureStore.deleteItemAsync(ACCESS_KEY),
        SecureStore.deleteItemAsync(REFRESH_KEY),
        SecureStore.deleteItemAsync(USER_KEY),
      ]);
      return refreshToken;
    });
    if (token) void endServerSession(token, refreshToken);
  },
}));

async function endServerSession(
  token: string,
  refreshToken: string | null,
): Promise<void> {
  if (beforeLogout) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      beforeLogout(token).catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 3_000);
      }),
    ]);
    clearTimeout(timer);
  }
  await send("/auth/logout", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(refreshToken ? { refreshToken } : {}),
  }).catch(() => undefined);
}

export type AdoptOutcome = "adopted" | "superseded" | "noTokens";

/**
 * Send a request that answers with a token pair (`verify-email`, `join`,
 * `register/restaurant`) and adopt the pair, unless the session moved on while
 * the request was in flight. The generation is read BEFORE `request` starts,
 * so a sign-out pressed during it makes the answer `superseded`: nothing is
 * written to SecureStore and the session stays signed out (audit of PR #436,
 * round 2, 2026-09-27). `noTokens` means the server answered without a pair.
 */
export async function requestThenAdopt<
  T extends { accessToken?: string; refreshToken?: string },
>(request: () => Promise<T>): Promise<{ result: T; outcome: AdoptOutcome }> {
  const generation = useSession.getState().generation;
  const result = await request();
  if (!result.accessToken) return { result, outcome: "noTokens" };
  const adopted = await useSession
    .getState()
    .adoptTokens(result.accessToken, result.refreshToken, generation);
  return { result, outcome: adopted ? "adopted" : "superseded" };
}

let renewal: { generation: number; result: Promise<string | null> } | null = null;

/**
 * Renew the access token. One request at a time: a screen that fires six reads
 * on an expired token renews once and the six share the answer.
 *
 * Resolves to the new token, or to `null` when the server refused the session
 * or the session moved on. Throws `SessionUnreachableError` when there was no
 * verdict: the gateway answers 401 for a dead session and 503 for a read that
 * failed, and a phone in a cellar gets no answer at all. None of those last
 * ones is a reason to sign anyone out.
 */
export function refreshAccessToken(): Promise<string | null> {
  const generation = useSession.getState().generation;
  if (renewal?.generation === generation) return renewal.result;
  const result = renew(generation).finally(() => {
    if (renewal?.result === result) renewal = null;
  });
  renewal = { generation, result };
  return result;
}

async function renew(generation: number): Promise<string | null> {
  const current = () => useSession.getState().generation;
  let access: string | undefined;
  let nextRefresh: string | undefined;
  let ended: string | undefined;
  try {
    const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
    if (!refreshToken) return null;
    const res = await send("/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) {
      // 401 is the one refusal `/auth/refresh` has. A 403 or 404 comes from
      // something in between: a guest wifi, or a gateway that is restarting.
      if (res.status === 401) return null;
      throw new SessionUnreachableError();
    }
    const body = await res.json();
    access = body.accessToken;
    nextRefresh = body.refreshToken;
    ended = body.houseAccessEnded?.restaurantId;
  } catch {
    if (current() !== generation) return null;
    throw new SessionUnreachableError();
  }
  if (current() !== generation) return null;
  if (!access) throw new SessionUnreachableError();
  // A failed write costs a renewal at the next launch, not this session.
  const written = await persistTokens(current, generation, access, nextRefresh)
    .catch(() => true);
  if (!written || current() !== generation) return null;
  const me = useSession.getState().user;
  if (!ended) {
    useSession.setState({ accessToken: access });
    // An ordinary refresh, still in the same house: touch this phone's
    // "last used" for it, exactly as sign-in and hydrate do (item 6,
    // 2026-09-19).
    await rememberSessionHouse(me);
    return access;
  }
  // The person is no longer a member of the house this session was in (ADR
  // 0164): the new session names none. Drop the house and its data at once,
  // whether or not `/auth/me` can be read, so the Today tab sends them to the
  // chooser instead of showing a house they left.
  const homeless = me && { ...me, restaurantId: undefined, role: undefined };
  useSession.setState({ accessToken: access, user: homeless });
  clearPersistedQueries();
  useFeedLocal.setState({ hidden: {}, clearedThisSession: 0 });
  if (homeless) {
    await writeMemory(forget(await readMemory(), homeless.id, ended));
    await persistUser(generation, homeless);
  }
  return access;
}

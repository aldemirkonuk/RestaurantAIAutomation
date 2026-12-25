import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";
import {
  QueryClientContext,
  notifyManager,
  type QueryClient,
} from "@tanstack/react-query";
import { errorTracking } from "../lib/error-tracking";
import { getBrowserTimezone } from "../lib/browserTimezone";
import { useAuthStore } from "../stores";
import {
  fallbackSignInMethods,
  type SignInMethodsResult,
} from "../lib/identityProviders";
import {
  clearHouseEnded,
  goToChooser,
  lastHouseHintFor,
  rememberSignInDevice,
  signInDeviceFor,
  storeSession,
  tokenClaims,
  tokenHouse,
} from "../lib/houseMemory";
import { doRefresh } from "../lib/sessionRefresh";
import { clearSignUpMail, noteSignUpMail } from "../lib/verificationMail";
import {
  BUSY_RETRY_TRIES,
  busyRetrySeconds,
  isHouseBusy,
  shareMeRead,
} from "../lib/authMe";
import { clearFlagSeeds } from "../lib/mudavym/flagSeed";
import { syncManager } from "../lib/sync-manager";
import { flushDoorOutbox } from "../lib/doorOutbox";
import { flushSpotCountOutbox } from "../lib/spotCountOutbox";
import { forgetDrafts } from "../pages/cellar/next/recipe/drafts";
import { currentQueueOwner, signOutWarning } from "../lib/queue-owner";
import { clearRegisterDraft } from "../lib/registerDraft";
import { offlineStorage } from "../lib/offline-storage";
import { forgetReplyHolds } from "../pages/communications/next/held-words";
import { ensurePersisted } from "../lib/deviceStorage";
import { forgetWarm } from "@/pages/reports/next/rp-warm";

/** How long sign-out waits for the read-cache clear before finishing anyway. */
export const SIGN_OUT_CACHE_CLEAR_MAX_MS = 2000;

/**
 * Forget every read the page holds. Called when the session stops naming the
 * house those reads came from: a house switch (once the new token is stored)
 * and sign-out. Many reads are keyed without the house, so without this the
 * page kept showing the last house's promotions, locks, versions and roster
 * under the new house's name, and refetched them only on a later focus
 * (PROCURE-04, MENU-01, OPS-03).
 *
 * Each query is reset, not merely dropped: `reset()` cancels a read still in
 * flight and tells every component watching it, so none goes on drawing the
 * old house's figures, and an old query a component still holds a reference
 * to (keepPreviousData) has no data left to lend. A query nobody watches is
 * then removed. Nothing refetches here: the caller decides when the new
 * house's reads start. Without a QueryClientProvider (tests that mount the
 * provider bare) there is no cache to forget.
 */
export function forgetHouseReads(client: QueryClient | undefined): void {
  // The reports page's warm start keeps this session's reads in sessionStorage
  // (r108 g8): they are the last house's and the last person's too.
  forgetWarm();
  clearFlagSeeds(); // the page-design answers were this house's too (perf-p10-2)
  if (!client) return;
  const cache = client.getQueryCache();
  notifyManager.batch(() => {
    for (const query of cache.getAll()) {
      query.reset();
      if (query.getObserversCount() === 0) cache.remove(query);
    }
  });
}

/**
 * Thrown by `login()` for backend auth failures. `code`/`provider` carry the
 * structured fields the API sends for OAuth-only accounts (see
 * auth.service.ts#validateUser) — e.g. `{ code: 'OAUTH_ONLY', provider:
 * 'microsoft' }` — so callers can branch on the real provider instead of
 * pattern-matching the human-readable message text.
 */
export class LoginError extends Error {
  constructor(
    message: string,
    public code?: string,
    public provider?: "google" | "microsoft",
    /** The gateway's HTTP status, when there was a response (401, 429 …). */
    public status?: number,
  ) {
    super(message);
    this.name = "LoginError";
  }
}

const API_URL = import.meta.env.VITE_API_GATEWAY_URL || "http://localhost:4000";
const api = axios.create({
  baseURL: API_URL,
  timeout: 20000,
});

/** Always stamp the latest token — defaults alone race with login / refresh. */
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = localStorage.getItem("accessToken");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const restaurantId = localStorage.getItem("activeRestaurantId");
  if (restaurantId) {
    config.headers["X-Restaurant-Id"] = restaurantId;
  }
  return config;
});

export interface User {
  userId: string;
  email: string;
  name: string;
  /**
   * The role IN THE SESSION'S HOUSE, from `/auth/me` (ADR 0164): the person's
   * access row there. Null for a session in no house. It is no longer the
   * account-wide `users.role`.
   */
  role: "owner" | "manager" | "staff" | null;
  /** The session's house, from its token; "" for a session in no house. */
  restaurantId: string;
  emailVerified?: boolean;
  studioRoles?: ("developer" | "certified_contributor" | "review_admin")[];
}

export interface RestaurantBranch {
  id: string;
  name: string;
  city: string | null;
  chain_id: string | null; // null = standalone restaurant (D-10)
  chain_name: string | null; // null = standalone; set = chain label for Header grouping
}

interface RegisterRestaurantData {
  name: string;
  email: string;
  password: string;
  restaurantName: string;
  address: string;
  city: string;
  country: string;
  stateProvince?: string;
  postalCode?: string;
  neighborhood?: string;
  phone?: string;
  cuisineType?: string;
  timezone?: string;
  /**
   * The money this house reports in, ISO 4217 alpha-3, from the sign-up form's
   * currency step.
   *
   * Omitted — not defaulted to `USD` — when the manager answered "not yet" or
   * when no default could be worked out from the address's country. The gateway
   * then writes NULL and every screen says "currency not recorded". Until
   * 2026-09-05 the column carried `DEFAULT 'USD'` and this payload never
   * mentioned it, which is how all fourteen production houses came to assert
   * dollars including two in Turkiye and one in London (ADR 0117 Q25).
   */
  currency?: string;
  /**
   * The coordinate of the Google Places selection, when the operator chose one.
   *
   * Omitted — not zeroed, not defaulted — for a hand-typed address. The gateway
   * writes NULL in that case, and `/settings` then says "no coordinate — set the
   * address" rather than pointing the weather overlay at a place nobody named
   * (ADR 0111 slice 1).
   */
  latitude?: number;
  longitude?: number;
  googlePlaceId?: string;
}

interface RegisterAccountData {
  name: string;
  email: string;
  password: string;
}

export interface CreateFirstHouseData {
  restaurantName: string;
  address: string;
  city: string;
  country: string;
  stateProvince?: string;
  postalCode?: string;
  neighborhood?: string;
  restaurantPhone?: string;
  timezone?: string;
  currency?: string;
  latitude?: number;
  longitude?: number;
  googlePlaceId?: string;
}

interface JoinViaInviteData {
  code: string;
  name: string;
  email: string;
  password: string;
  /** The invite mail's secret (ADR 0229 fork 9); only a join carrying it verifies. */
  emailSecret?: string;
}

/**
 * A house that opened. `detailsLoaded` is false when the house and its
 * session are in place but the `/auth/me` read after them failed (F-006).
 */
export interface HouseOpened {
  restaurantId: string;
  detailsLoaded: boolean;
}

/**
 * An account that was created. `detailsLoaded` is false when the account and
 * its tokens are in place but the `/auth/me` read after them failed.
 */
export interface AccountCreated {
  detailsLoaded: boolean;
}

/**
 * The session read is waiting out a busy gateway (429 or no answer): the
 * route stays, the person is not signed out, and a calm line says so.
 * `retryAt` is when the next retry fires; `gaveUp` is after the last retry failed too.
 */
export type MeBusy = { retryAt: number } | { gaveUp: true };

export interface AuthContextType {
  user: User | null;
  loading: boolean;
  /** Set while `loading` waits on a busy gateway; null otherwise. */
  meBusy?: MeBusy | null;
  /**
   * False from boot until the session's houses have been read (or it is
   * known there is no session). While it is false, `activeRestaurantId` being
   * null means "not read yet", never "this account has no house" - a page must
   * not say "no restaurant is active" or "the read failed" before this is
   * true (ADR 0020: a failed read says it failed; an unread one says nothing).
   * Test doubles that omit the field are treated as resolved: gate on
   * `houseResolved === false`, not on `!houseResolved`.
   */
  houseResolved: boolean;
  error: string | null;
  clearError: () => void;
  activeRestaurantId: string | null;
  /** Role at the active branch from user_restaurant_access; null if unknown */
  activeRole: "owner" | "manager" | "staff" | null;
  availableRestaurants: RestaurantBranch[];
  /**
   * Move the session into another of the person's houses (or choose one when
   * it names none). Resolves true when the server issued the new session;
   * false, with nothing changed, when it refused. The page never relabels
   * itself on a refusal (ADR 0164, R6).
   */
  setActiveRestaurantId: (restaurantId: string) => Promise<boolean>;
  login: (email: string, password: string) => Promise<void>;
  register: (data: RegisterData) => Promise<void>;
  registerAccount: (data: RegisterAccountData) => Promise<AccountCreated>;
  registerAccountWithGoogle: (token: string) => Promise<AccountCreated>;
  createFirstHouse: (data: CreateFirstHouseData) => Promise<HouseOpened>;
  registerRestaurant: (data: RegisterRestaurantData) => Promise<void>;
  joinViaInvite: (data: JoinViaInviteData) => Promise<void>;
  loginWithGoogle: (token: string) => Promise<void>;
  loginWithMicrosoft: (token: string) => Promise<void>;
  /**
   * Take a session the gateway minted after a passkey or an emailed code
   * (ADR 0222 / ADR 0229): the same storage and `/auth/me` read as `login`.
   */
  signInWithSession: (pair: { accessToken: string; refreshToken: string }) => Promise<void>;
  /**
   * Identity-first sign-in: ask the gateway which methods this address
   * actually has. Never throws — an unreachable gateway resolves to
   * `fallbackSignInMethods()` (marked `assumed`) so the page degrades to the
   * form it had before rather than locking the user out. See ADR 0024.
   */
  resolveSignInMethods: (email: string) => Promise<SignInMethodsResult>;
  /**
   * The person signing out (ADR 0241, OD-203 (c)). With changes of theirs not
   * yet sent it first tries to send them, then asks; `false` means they chose
   * to stay signed in and nothing changed. On sign-out their queued changes on
   * this device are removed — the queue is a cache of their session.
   */
  logout: () => Promise<boolean>;
  refreshToken: () => Promise<void>;
  /**
   * Read `/auth/me` again for the session already stored, and set the user.
   * True when it read; false when there is no stored session or the read
   * failed again (429, network). For a page that holds a session whose first
   * read failed, e.g. /verify-email after an account was created.
   */
  refreshUser: () => Promise<boolean>;
  refreshBranches: () => Promise<void>;
  isAuthenticated: boolean;
}

interface RegisterData {
  email: string;
  password: string;
  name: string;
  restaurantId: string;
  role: "owner" | "manager" | "staff";
  phone?: string;
}

/**
 * Exported so tests and Storybook can supply a mock auth value directly,
 * bypassing AuthProvider's network + localStorage bootstrap. Application code
 * should use `useAuth()` / `<AuthProvider>` rather than consuming this.
 */
export const AuthContext = createContext<AuthContextType | undefined>(
  undefined,
);
const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

// ── 401 Interceptor: auto-refresh with deduplication ───────────────
// The refresh itself lives in `lib/sessionRefresh.ts` — the one
// implementation this interceptor, `refreshTokenFn` below, and
// `stores/authStore.ts`'s `loadUser` all call, so a 401 on this axios
// instance and a concurrent refresh started from a different module share
// one in-flight request and one outcome rather than racing (ADR 0164, item
// 2/3: three separate refresh implementations used to disagree on whether a
// 503 keeps the session, and could double-spend one refresh token).
// Re-exported so existing importers of `doRefresh` from this module (the
// axios interceptor's own tests) keep working unchanged.
export { doRefresh };

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };
    // Only intercept 401s that are NOT the refresh or login calls themselves
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes("/auth/refresh") &&
      !originalRequest.url?.includes("/auth/login")
    ) {
      originalRequest._retry = true;

      // `doRefresh` is single-flight on its own now, shared with every other
      // caller in the app — no local dedup wrapper needed here any more.
      const newToken = await doRefresh();
      if (newToken) {
        originalRequest.headers["Authorization"] = `Bearer ${newToken}`;
        api.defaults.headers.common["Authorization"] = `Bearer ${newToken}`;
        return api(originalRequest);
      }
      if (!localStorage.getItem("refreshToken")) {
        delete api.defaults.headers.common["Authorization"];
      }
    }
    // A session in no house asked for something that belongs to a house (ADR
    // 0164, R4): the person has not chosen one yet.
    if (
      error.response?.status === 403 &&
      (error.response.data as { code?: string } | undefined)?.code ===
        "HOUSE_REQUIRED"
    ) {
      goToChooser();
    }
    return Promise.reject(error);
  },
);

/** `/auth/me`'s person, with the session's house taken from its token. */
function userFrom(
  me: Record<string, unknown>,
  accessToken: string | null,
): User {
  const studioRoles = (() => {
    try {
      const payload = accessToken
        ? JSON.parse(atob(accessToken.split(".")[1]))
        : null;
      return payload?.app_metadata?.roles ?? [];
    } catch {
      return [];
    }
  })();
  return {
    ...(me as unknown as User),
    studioRoles,
    role: (me.role as User["role"]) ?? null,
    restaurantId:
      (typeof me.restaurantId === "string" && me.restaurantId) ||
      tokenHouse(accessToken) ||
      "",
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [meBusy, setMeBusy] = useState<MeBusy | null>(null);
  // True once the branch read for the loaded user has answered, however it
  // answered. Reset whenever the user changes, so a switch of account never
  // inherits the last account's "resolved".
  const [branchesRead, setBranchesRead] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeRestaurantId, setActiveRestaurantIdState] = useState<
    string | null
  >(null);
  const [availableRestaurants, setAvailableRestaurants] = useState<
    RestaurantBranch[]
  >([]);
  const [activeRole, setActiveRole] = useState<
    "owner" | "manager" | "staff" | null
  >(null);
  const branchFetchSeq = React.useRef(0);
  // Optional on purpose: the app nests this provider inside
  // QueryClientProvider (App.tsx), but `useQueryClient()` throws without one.
  const queryClient = useContext(QueryClientContext);
  // Bumped each time a switch forgets the last house's reads; the effect
  // below then refetches what is still on screen, under the new token.
  const [houseReadsForgotten, setHouseReadsForgotten] = useState(0);

  // Configure axios defaults
  useEffect(() => {
    const token = localStorage.getItem("accessToken");
    if (token) {
      api.defaults.headers.common["Authorization"] = `Bearer ${token}`;
    }
  }, []);

  useEffect(() => {
    if (user) {
      // Only opaque identifiers reach the error tracker. `user.email` and
      // `user.name` are in scope here and are deliberately not passed: an
      // error report needs to be routable to an account, not to a person.
      errorTracking.setUser({
        id: user.userId,
        restaurantId: user.restaurantId,
      });
      // Signed in or restored: ask the browser to keep this device's unsent
      // work (once per page load, only where asking is silent — see
      // lib/deviceStorage.ts). Never awaited, never in a write path.
      void ensurePersisted().catch(() => {});
    } else {
      errorTracking.setUser(null);
    }
  }, [user]);

  // Load user from token on mount
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loadUser = async () => {
      const token = localStorage.getItem("accessToken");
      if (!token) {
        setLoading(false);
        return;
      }
      if (token === "demo-token") {
        localStorage.removeItem("accessToken");
        localStorage.removeItem("refreshToken");
        localStorage.removeItem("demoMode");
        setLoading(false);
        return;
      }

      // One `/auth/me` per page load: the auth store asks the same question
      // as it is imported, and `shareMeRead` hands both the one answer.
      let retries = 0;
      for (;;) {
        try {
          const response = await shareMeRead(
            () => api.get("/api/v1/auth/me"),
            "context",
          );
          if (cancelled) return;
          // Studio roles come from the JWT itself (app_metadata.roles), and the
          // session's house from the token when /auth/me names none.
          setUser(
            userFrom(response.data.user, localStorage.getItem("accessToken")),
          );
          setMeBusy(null);
          setLoading(false);
          return;
        } catch (err) {
          if (cancelled) return;
          // A busy gateway (429) or no answer at all says "ask again", never
          // "sign in again": keep the route and the tokens, say so, and ask
          // again after the gateway's own Retry-After (else 3 s), up to three times. Only a
          // 401 that the refresh could not mend ends the session.
          if (isHouseBusy(err)) {
            console.warn("/auth/me is busy; keeping the session.", err);
            if (retries >= BUSY_RETRY_TRIES) {
              setMeBusy({ gaveUp: true });
              return; // `loading` stays true: the guards keep the route.
            }
            retries += 1;
            const wait = busyRetrySeconds(err);
            setMeBusy({ retryAt: Date.now() + wait * 1000 });
            await new Promise<void>((resolve) => {
              timer = setTimeout(resolve, wait * 1000);
            });
            if (cancelled) return;
            continue;
          }
          console.error("Failed to load user:", err);
          // Only a 401 means the token is invalid (POS lens, absence-as-health 9).
          //
          // This used to delete BOTH tokens on ANY error from GET /auth/me. A 429
          // after ordinary use — measured live on the lens run — therefore sent
          // five page loads to /login and destroyed the refresh token, so the
          // session could not be recovered even once the limit cleared. A rate
          // limit, a 500, and a dropped connection all say "ask again later";
          // none of them says "you are not who you said you were".
          //
          // 403 is deliberately NOT included: a token that authenticates but is
          // not allowed here is still a valid token, and throwing it away turns
          // a permissions problem into a login problem.
          const status = (err as { response?: { status?: number } })?.response
            ?.status;
          if (status === 401) {
            // ADR 0164, item 2/3 (round 2, 2026-09-19): by the time this catch
            // runs, the response interceptor above has ALREADY awaited
            // `doRefresh()` for this exact 401 — it sits between the request
            // and this catch in the same promise chain, on this same `api`
            // instance. `doRefresh` removes the stored refresh token only on a
            // genuine sign-out (the refresh token itself was rejected); a
            // `houseAccessEnded` refresh stores a fresh, no-house pair and
            // sends the person to the chooser, and a 503 or a dropped
            // connection while refreshing leaves the original pair untouched —
            // both keep a session on disk. This used to delete both tokens
            // whenever the ORIGINAL request 401'd, with no such check, which
            // silently discarded whichever of those two `doRefresh` had just
            // decided to keep — the ordinary way anyone reloads a page after
            // their house access ended, not just the tab-stayed-open case.
            if (!localStorage.getItem("refreshToken")) {
              localStorage.removeItem("accessToken");
              localStorage.removeItem("refreshToken");
            } else {
              console.warn(
                "Keeping the session: the shared refresh kept a session on " +
                  "disk (houseAccessEnded, or a transient refresh failure), " +
                  "not a sign-out.",
              );
            }
          } else {
            console.warn(
              `Keeping the session: /auth/me failed with ${status}, ` +
                "which is not an authentication failure.",
            );
          }
          setMeBusy(null);
          setLoading(false);
          return;
        }
      }
    };

    void loadUser();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Centralized branch fetch — reused by initial load and refreshBranches()
  // IMPORTANT: preserves activeRestaurantId via the validSaved check below.
  // Do NOT reset activeRestaurantId on refresh — the validSaved check handles it correctly.
  const fetchAndSetBranches = useCallback(
    async (fallbackRestaurantId?: string, readList = true) => {
      const requestId = ++branchFetchSeq.current;
      const resolveJwtRestaurantId = (): string | null => {
        try {
          const token = localStorage.getItem("accessToken");
          if (!token) return null;
          const payload = JSON.parse(atob(token.split(".")[1]));
          const rid = payload?.restaurantId as string | undefined;
          return rid && isUuid(rid) ? rid : null;
        } catch {
          return null;
        }
      };

      const readCachedBranches = (): RestaurantBranch[] => {
        try {
          const raw = localStorage.getItem("availableRestaurants");
          if (!raw) return [];
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) return [];
          return parsed.filter(
            (b: RestaurantBranch) =>
              b && typeof b.id === "string" && isUuid(b.id),
          );
        } catch {
          return [];
        }
      };

      const applyBranches = (branches: RestaurantBranch[]) => {
        if (requestId !== branchFetchSeq.current) return;
        setAvailableRestaurants(branches);
        localStorage.setItem("availableRestaurants", JSON.stringify(branches));

        // The active house is the one the session's TOKEN names, and nothing
        // else (ADR 0164, R1). This used to take the id saved in localStorage
        // when it was in the list, else `branches[0]` from an unordered query,
        // without asking the server for a token: after signing out and in, a
        // person with several houses could see one house's name while every
        // read came from another (research §1 b). A session in no house has
        // no active house; ProtectedRoute sends it to the chooser.
        const resolvedActive = resolveJwtRestaurantId();

        setActiveRestaurantIdState(resolvedActive);
        if (resolvedActive) {
          localStorage.setItem("activeRestaurantId", resolvedActive);
          api.defaults.headers.common["X-Restaurant-Id"] = resolvedActive;
          useAuthStore.getState().setActiveRestaurantId(resolvedActive);
        } else {
          localStorage.removeItem("activeRestaurantId");
          delete api.defaults.headers.common["X-Restaurant-Id"];
          useAuthStore.setState({ activeRestaurantId: null });
        }
      };

      // An address not yet verified is refused the list (403
      // EMAIL_NOT_VERIFIED: the route is not one of the unverified escape
      // hatches, ADR 0229 fork 6), so such a session does not ask: the
      // refusal was a console error on every /verify-email load (merge train
      // B3 walk). It takes the same fallback a failed read takes, below.
      if (readList) {
        try {
          const response = await api.get("/api/v1/organizations/branches");
          if (requestId !== branchFetchSeq.current) return;

          const raw = response.data;
          const branches: RestaurantBranch[] = Array.isArray(raw)
            ? raw
            : Array.isArray(raw?.data)
              ? raw.data
              : [];

          if (branches.length > 0) {
            applyBranches(branches);
            return;
          }
        } catch (err) {
          console.warn(
            "Failed to fetch branches, falling back to single restaurant:",
            err,
          );
        }

        if (requestId !== branchFetchSeq.current) return;
      }

      // Prefer a previously fetched multi-location list over inventing a single stub.
      const cached = readCachedBranches();
      if (cached.length > 1) {
        applyBranches(cached);
        return;
      }

      // Fallback when the list could not be read: the token's house, and only
      // that. NEVER a saved id, the first cached branch or the userId: the
      // page must not show a house the session is not in.
      const candidate =
        resolveJwtRestaurantId() ||
        (fallbackRestaurantId && isUuid(fallbackRestaurantId)
          ? fallbackRestaurantId
          : null);

      if (!candidate) {
        applyBranches(cached);
        return;
      }

      const fallbackBranch: RestaurantBranch = cached.find(
        (b) => b.id === candidate,
      ) ?? {
        id: candidate,
        name: "My Restaurant",
        city: null,
        chain_id: null,
        chain_name: null,
      };
      applyBranches([fallbackBranch]);
    },
    [],
  );

  // Keyed on the person's id, not the `user` object: creating a house swaps
  // the object (same person) in the same breath as the active house changes,
  // and each swap re-ran this read (two `/auth/me/role` per new house).
  const signedInUserId = user?.userId ?? null;
  // What `/auth/me` said about the token's house, as plain values, so this read
  // still re-runs only when the person, the house or that answer changes.
  const meHouseId = user?.restaurantId ?? null;
  const meHouseRole = (user?.role as string | null | undefined) ?? null;
  useEffect(() => {
    if (!signedInUserId) {
      setActiveRole(null);
      return;
    }
    const tid = activeRestaurantId;
    const token = localStorage.getItem("accessToken");
    if (!tid || !token || !isUuid(tid)) {
      setActiveRole(null);
      return;
    }
    // `/auth/me` already says the role in the token's house (ADR 0164). When
    // the active house is that house, take it from there and skip the second
    // call; ask only for a house the token is not in.
    if (
      meHouseId === tid &&
      meHouseRole &&
      ["owner", "manager", "staff"].includes(meHouseRole)
    ) {
      setActiveRole(meHouseRole as "owner" | "manager" | "staff");
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data } = await api.get("/api/v1/auth/me/role", {
          params: { restaurantId: tid },
        });
        if (cancelled) return;
        const r = data.role as string | null | undefined;
        if (r && ["owner", "manager", "staff"].includes(r)) {
          setActiveRole(r as "owner" | "manager" | "staff");
        } else setActiveRole(null);
      } catch {
        if (!cancelled) setActiveRole(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedInUserId, activeRestaurantId, meHouseId, meHouseRole]);

  // Public refresh — can be called after chain/location changes to update the branch switcher
  const refreshBranches = useCallback(async () => {
    if (!user?.userId) return;
    await fetchAndSetBranches(user.restaurantId, user.emailVerified !== false);
  }, [user, fetchAndSetBranches]);

  // Sync restaurant context when user changes
  useEffect(() => {
    if (!user) {
      setAvailableRestaurants([]);
      setActiveRestaurantIdState(null);
      setActiveRole(null);
      setBranchesRead(false);
      return;
    }

    let current = true;
    setBranchesRead(false);
    void fetchAndSetBranches(user.restaurantId, user.emailVerified !== false).finally(() => {
      if (current) setBranchesRead(true);
    });
    return () => {
      current = false;
    };
  }, [user, fetchAndSetBranches]);

  // Two quick switches race: only the LAST one may land, or an earlier
  // response arriving late would put the page back in the house it left.
  const branchSwitchSequence = useRef(0);
  const setActiveRestaurantId = useCallback(
    async (restaurantId: string): Promise<boolean> => {
      const sequence = ++branchSwitchSequence.current;
      if (!isUuid(restaurantId)) {
        return false;
      }

      try {
        // Re-issue the session in that house. The server mints it only where
        // the person holds an active membership (ADR 0164).
        const response = await api.post("/api/v1/auth/switch-restaurant", {
          restaurantId,
        });
        if (sequence !== branchSwitchSequence.current) return false;
        const { accessToken, refreshToken } = response.data;
        if (!accessToken || !refreshToken)
          throw new Error("The branch switch returned no session.");
        // The device read cache: providers and calendar rows are keyed by
        // house, but notifications are keyed by person only, and a failed
        // read falls back to them. Cleared before the new session is stored,
        // bounded as at sign-out (IndexedDB's open has hung on WebKit).
        try {
          await Promise.race([
            offlineStorage.clearEntityCache(),
            new Promise<void>((resolve) =>
              setTimeout(resolve, SIGN_OUT_CACHE_CLEAR_MAX_MS),
            ),
          ]);
        } catch (err) {
          console.error("Could not clear the read cache at a house switch:", err);
        }
        if (sequence !== branchSwitchSequence.current) return false;
        const house = storeSession(accessToken, refreshToken);
        api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;
        if (house !== restaurantId) return false;
        clearHouseEnded();
        forgetReplyHolds();

        // The token now names the new house: forget the last house's reads
        // before anything renders under the new name (PROCURE-04, MENU-01,
        // OPS-03). Same tick as the state below, so no read lands between.
        forgetHouseReads(queryClient);
        setHouseReadsForgotten((n) => n + 1);
        setActiveRestaurantIdState(house);
        api.defaults.headers.common["X-Restaurant-Id"] = house;
        // Sync Zustand store so all consumers (Providers, Dashboard, etc.) re-render immediately
        useAuthStore.getState().setActiveRestaurantId(house);

        // The role is the role in THIS house now; `/auth/me` reads it from the
        // new session.
        const me = await api.get("/api/v1/auth/me");
        setUser(userFrom(me.data.user, accessToken));
        return true;
      } catch (err) {
        // A refused switch stays in the current house and says so. This used
        // to relabel the page anyway, "proceeding with X-Restaurant-Id header
        // only", a header the gateway reads nowhere: the page showed the new
        // house while every read still came from the old one (ADR 0164, R6).
        console.warn("switch-restaurant refused; staying in this house", err);
        return false;
      }
    },
    [queryClient],
  );

  // After a switch forgot the last house's reads, read again what is still
  // on screen. Child effects run before this one, so a component whose key
  // carries the house has already moved to the new house's key; only the
  // reads still watched are refetched, and the old house's keys are not.
  // `cancelRefetch: false` joins a read already started instead of
  // restarting it.
  useEffect(() => {
    if (houseReadsForgotten === 0 || !queryClient) return;
    void queryClient.refetchQueries(
      { type: "active" },
      { cancelRefetch: false },
    );
  }, [houseReadsForgotten, queryClient]);

  const login = useCallback(async (email: string, password: string) => {
    try {
      setError(null);
      setLoading(true);
      // `lastHouses` is this device's memory of the house THIS email used on
      // it; the server lands the person by it or asks them to choose (ADR
      // 0164). A pair naming no house means "choose": ProtectedRoute sends
      // the person to /choose-house. Only the entry for the email being
      // submitted is ever sent, never any other account this device
      // remembers (item 8, 2026-09-19).
      const hint = lastHouseHintFor(email);
      // The known-device token this device was given at its last login for
      // THIS email; it earns the device its own rate-limit bucket (QA round
      // 19). Never sent for another email.
      const signInDevice = signInDeviceFor(email);
      const response = await api.post("/api/v1/auth/login", {
        email,
        password,
        lastHouses: hint ? [hint] : [],
        ...(signInDevice ? { signInDevice } : {}),
      });

      const { accessToken, refreshToken: refresh } = response.data;
      rememberSignInDevice(email, response.data.signInDevice);

      storeSession(accessToken, refresh);
      api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;

      const userResponse = await api.get("/api/v1/auth/me");
      setUser(userFrom(userResponse.data.user, accessToken));
    } catch (err: any) {
      // A network-level failure says what the person can do about it, and
      // nothing else. It used to read "Start the API Gateway: cd
      // apps/api-gateway && pnpm start:dev" — a developer instruction that
      // shipped to production and told a customer on mudavym.com to run a
      // terminal command. It was also misleading in the case that actually
      // occurred: the gateway was running fine and the real cause was a
      // CORS-blocked origin, which a browser reports as an indistinguishable
      // network error. Say the honest thing — we could not reach it — and
      // leave the diagnosis to the logs.
      const message =
        err?.code === "ERR_NETWORK" && !err?.response
          ? "We couldn't reach the server. Check your connection and try again — if this keeps happening, it's on our side, not yours."
          : err?.response?.data?.message || err?.message || "Login failed.";
      setError(message);
      // Preserve the structured { code, provider } the backend sends for
      // OAuth-only accounts — callers (Login.tsx) branch on `provider` to
      // decide which sign-in flow to redirect into. Don't make them
      // regex-parse the human-readable `message` for that.
      throw new LoginError(
        message,
        err?.response?.data?.code,
        err?.response?.data?.provider,
        err?.response?.status,
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const signInWithSession = useCallback(
    async (pair: { accessToken: string; refreshToken: string }) => {
      setError(null);
      // One helper stores every session (ADR 0164), exactly as `login` and
      // every other sign-in door does: it reads the house the TOKEN names
      // (or clears one an earlier session on this device left) instead of
      // this call writing localStorage directly and skipping that logic. A
      // passkey/emailed-code sign-in used to leave `activeRestaurantId`
      // untouched, so a multi-house account (or one whose device last used a
      // house it has since left) could show a stale house until something
      // else happened to call `storeSession`.
      storeSession(pair.accessToken, pair.refreshToken);
      api.defaults.headers.common["Authorization"] = `Bearer ${pair.accessToken}`;
      const userResponse = await api.get("/api/v1/auth/me");
      setUser(userFrom(userResponse.data.user, pair.accessToken));
    },
    [],
  );

  const register = useCallback(async (data: RegisterData) => {
    try {
      setError(null);
      setLoading(true);
      const response = await api.post("/api/v1/auth/register", data);

      const { accessToken, refreshToken: refresh } = response.data;

      localStorage.setItem("accessToken", accessToken);
      localStorage.setItem("refreshToken", refresh);
      api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;

      const userResponse = await api.get("/api/v1/auth/me");
      setUser(userResponse.data.user);
    } catch (err: any) {
      const message = err.response?.data?.message || "Registration failed";
      setError(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const registerRestaurant = useCallback(
    async (data: RegisterRestaurantData) => {
      try {
        setError(null);
        setLoading(true);
        // Item 62 (2026-09-27): the caller's own zone if it sent one,
        // otherwise the browser's — wrapped so a browser that will not say
        // (or doesn't fully implement `Intl`) omits the field rather than
        // throwing before the request is sent. See lib/browserTimezone.ts.
        const response = await api.post("/api/v1/auth/register/restaurant", {
          ...data,
          timezone: data.timezone || getBrowserTimezone(),
        });
        const { accessToken, refreshToken: refresh } = response.data;
        storeSession(accessToken, refresh);
        // What became of the verification mail, kept for /verify-email, where
        // Register.tsx sends the owner next: a send that did not leave is said
        // there in words, never as "check your inbox" (as registerAccount).
        noteSignUpMail(response.data?.verificationMail, data.email);
        api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;
        const userResponse = await api.get("/api/v1/auth/me");
        setUser(userFrom(userResponse.data.user, accessToken));
      } finally {
        // No catch: the error reaches Register.tsx whole, status and all, and
        // the gateway's own text is never stored to be shown (F-006).
        setLoading(false);
      }
    },
    [],
  );

  const establishSession = useCallback(async (response: {
    data: { accessToken: string; refreshToken: string };
  }) => {
    const { accessToken, refreshToken: refresh } = response.data;
    // One helper stores every session (ADR 0164): a new account names no
    // house yet (ADR 0213), so this also clears any house an earlier session
    // on this device left in `activeRestaurantId`.
    storeSession(accessToken, refresh);
    api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;
    // The account exists and its tokens are stored once the POST answered, so
    // a failed session read (429, network) must not read as a failed sign-up:
    // the page would stay on /register and the next press would meet the new
    // row as "already registered". /verify-email reads /auth/me again.
    try {
      const userResponse = await api.get("/api/v1/auth/me");
      setUser(userFrom(userResponse.data.user, accessToken));
      return { detailsLoaded: true };
    } catch {
      return { detailsLoaded: false };
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (!localStorage.getItem("accessToken")) return false;
    try {
      const userResponse = await api.get("/api/v1/auth/me");
      setUser(
        userFrom(userResponse.data.user, localStorage.getItem("accessToken")),
      );
      return true;
    } catch {
      return false;
    }
  }, []);

  const registerAccount = useCallback(
    async (data: RegisterAccountData) => {
      try {
        setError(null);
        setLoading(true);
        const response = await api.post("/api/v1/auth/register/account", data);
        // What became of the verification mail (onboarding OB-6), kept for
        // /verify-email, where Register.tsx sends the new account next: a
        // send that did not leave, or did not confirm, is said there in words
        // and never as "check your inbox".
        noteSignUpMail(response.data?.verificationMail, data.email);
        return await establishSession(response);
      } catch (err: any) {
        const message = err.response?.data?.message || "Registration failed";
        setError(message);
        throw new Error(message);
      } finally {
        setLoading(false);
      }
    },
    [establishSession],
  );

  const registerAccountWithGoogle = useCallback(
    async (token: string) => {
      try {
        setError(null);
        setLoading(true);
        return await establishSession(
          await api.post("/api/v1/auth/register/google", { token }),
        );
      } catch (err: any) {
        const message =
          err.response?.data?.message || "Google registration failed";
        setError(message);
        throw new Error(message);
      } finally {
        setLoading(false);
      }
    },
    [establishSession],
  );

  const createFirstHouse = useCallback(
    async (data: CreateFirstHouseData): Promise<HouseOpened> => {
      const response = await api.post("/api/v1/auth/register/house", data);
      const { restaurantId, accessToken, refreshToken: refresh } = response.data;
      // A person who already had a house moves into the new one, so the
      // device read cache goes as at a switch: notifications are keyed by
      // person only, and a failed read falls back to them. Cleared before
      // the new session is stored, bounded as at sign-out.
      try {
        await Promise.race([
          offlineStorage.clearEntityCache(),
          new Promise<void>((resolve) =>
            setTimeout(resolve, SIGN_OUT_CACHE_CLEAR_MAX_MS),
          ),
        ]);
      } catch (err) {
        console.error("Could not clear the read cache for a new house:", err);
      }
      // `activeRestaurantId` follows the TOKEN's house (ADR 0164), and the
      // device remembers it as this person's last house.
      const house = storeSession(accessToken, refresh) ?? restaurantId;
      api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;
      api.defaults.headers.common["X-Restaurant-Id"] = house;
      clearHouseEnded();
      // A person who already had a house moves into the new one: its reads
      // start empty, as at a switch.
      forgetHouseReads(queryClient);
      setHouseReadsForgotten((n) => n + 1);
      setActiveRestaurantIdState(house);
      useAuthStore.getState().setActiveRestaurantId(house);
      // The house is open by here. A failed `/auth/me` is said as that, not
      // as a house that failed to open (F-006, scope item 5).
      try {
        const userResponse = await api.get("/api/v1/auth/me");
        setUser(userFrom(userResponse.data.user, accessToken));
        return { restaurantId: house, detailsLoaded: true };
      } catch (err) {
        console.warn("house opened; /auth/me did not load", err);
        // The role in the new house is the token's too, so a page that asks
        // for the owner opens before `/auth/me` catches up.
        const role = (tokenClaims(accessToken)?.role ?? null) as User["role"];
        setUser((prev) =>
          prev ? { ...prev, restaurantId: house, role } : prev,
        );
        return { restaurantId: house, detailsLoaded: false };
      }
    },
    [queryClient],
  );

  const joinViaInvite = useCallback(async (data: JoinViaInviteData) => {
    try {
      setError(null);
      setLoading(true);
      const response = await api.post("/api/v1/auth/join", data);
      const { accessToken, refreshToken: refresh } = response.data;
      storeSession(accessToken, refresh);
      // Present only when this join mailed a verification link.
      noteSignUpMail(response.data?.verificationMail, data.email);
      api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;
      const userResponse = await api.get("/api/v1/auth/me");
      setUser(userFrom(userResponse.data.user, accessToken));
    } catch (err: any) {
      const message =
        err.response?.data?.message || "Failed to join restaurant";
      setError(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const resolveSignInMethods = useCallback(
    async (email: string): Promise<SignInMethodsResult> => {
      const normalized = email.trim().toLowerCase();
      try {
        const response = await api.post("/api/v1/auth/sign-in-methods", {
          email: normalized,
        });
        const { methods, unavailable, declared, noSignInMethod } =
          response.data;
        // Trust the server's shape, but never let a malformed payload render
        // an empty page: an unusable response is the same situation as an
        // unreachable one.
        if (!Array.isArray(methods)) return fallbackSignInMethods(normalized);
        return {
          email: response.data.email ?? normalized,
          methods,
          unavailable: Array.isArray(unavailable) ? unavailable : [],
          declared: Array.isArray(declared) ? declared : [],
          noSignInMethod: noSignInMethod === true,
        };
      } catch {
        // Deliberately swallowed. A 429, a 500 or a dead gateway must not
        // strand someone on a page that used to work — they get the standard
        // form and the existing "Invalid credentials" path.
        return fallbackSignInMethods(normalized);
      }
    },
    [],
  );

  const loginWithGoogle = useCallback(async (token: string) => {
    try {
      setError(null);
      setLoading(true);
      // Only this device's memory of the email inside Google's own ID token
      // is sent, never any other account it remembers (item 8, 2026-09-19).
      const hint = lastHouseHintFor(tokenClaims(token)?.email);
      const response = await api.post("/api/v1/auth/oauth/google", {
        token,
        lastHouses: hint ? [hint] : [],
      });

      const { accessToken, refreshToken: refresh } = response.data;

      storeSession(accessToken, refresh);
      api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;

      const userResponse = await api.get("/api/v1/auth/me");
      setUser(userFrom(userResponse.data.user, accessToken));
    } catch (err: any) {
      const message = err.response?.data?.message || "Google login failed";
      setError(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loginWithMicrosoft = useCallback(async (token: string) => {
    try {
      setError(null);
      setLoading(true);
      // Only this device's memory of the email inside Microsoft's own ID
      // token is sent, never any other account it remembers (item 8,
      // 2026-09-19).
      const hint = lastHouseHintFor(tokenClaims(token)?.email);
      const response = await api.post("/api/v1/auth/oauth/microsoft", {
        token,
        lastHouses: hint ? [hint] : [],
      });

      const { accessToken, refreshToken: refresh } = response.data;

      storeSession(accessToken, refresh);
      api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;

      const userResponse = await api.get("/api/v1/auth/me");
      setUser(userFrom(userResponse.data.user, accessToken));
    } catch (err: any) {
      const message = err.response?.data?.message || "Microsoft login failed";
      setError(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  // The session ends without the person choosing it (a refused refresh). Their
  // queued changes are KEPT, bound to them and their house, and sent after
  // they sign in again; no one else's session can send them (ADR 0241).
  const endSession = useCallback(async () => {
    try {
      // QA round 11, R11-07: the refresh token goes too, so the gateway
      // refuses it after sign-out instead of minting pairs for a week.
      await api.post("/api/v1/auth/logout", {
        refreshToken: localStorage.getItem("refreshToken") ?? undefined,
      });
    } catch (err) {
      console.error("Logout error:", err);
    } finally {
      localStorage.removeItem("accessToken");
      localStorage.removeItem("refreshToken");
      localStorage.removeItem("demoMode");
      localStorage.removeItem("activeRestaurantId");
      localStorage.removeItem("availableRestaurants");
      // `mudavym.lastHouse.v1` is kept on purpose (ADR 0164, R3): it holds
      // only ids and times, and it is what lets this person go straight back
      // into their house tomorrow.
      clearHouseEnded();
      // The sign-up's mail note (OB-6) was this account's: on a shared device
      // the next person's /verify-email must not say a send of theirs failed.
      clearSignUpMail();
      // A half-written Mail reply is this person's, in this house (r109 g2).
      forgetReplyHolds();
      // The read cache was this session's: the next person on a shared device
      // must not see it. Cache only — unsent work is ADR 0241's to decide.
      // Bounded: IndexedDB's open has no timeout and has hung on WebKit, and a
      // clear that never settles must not leave the screen signed in with the
      // tokens already gone. The cache rows expire in minutes either way.
      try {
        await Promise.race([
          offlineStorage.clearEntityCache(),
          new Promise<void>((resolve) => setTimeout(resolve, SIGN_OUT_CACHE_CLEAR_MAX_MS)),
        ]);
      } catch (err) {
        console.error("Could not clear the read cache at sign-out:", err);
      }
      // The in-memory reads too, and the changes this session made: none of
      // it is the next person's to see.
      forgetHouseReads(queryClient);
      queryClient?.getMutationCache().clear();
      // Unsaved recipe lines are the signed-out person's, not the next one's.
      forgetDrafts();
      delete api.defaults.headers.common["Authorization"];
      delete api.defaults.headers.common["X-Restaurant-Id"];
      setUser(null);
      setActiveRole(null);
    }
  }, [queryClient]);

  // The founder, 2026-09-29 (OD-203): "If the person signs out, however, the
  // data is lose, lost, right? This is the best way since it's basically cache
  // and you signed out basically." And for the web app: "do the standard
  // industry application" — try to send, warn with the count, then clear.
  const logout = useCallback(async (): Promise<boolean> => {
    const who = currentQueueOwner()?.userId ?? null;
    if (who) {
      let unsent = 0;
      try {
        // Door receipts and spot counts flush themselves; give them their
        // chance too before anything is counted as lost.
        if (navigator.onLine)
          await Promise.allSettled([flushDoorOutbox(), flushSpotCountOutbox()]);
        unsent = await syncManager.unsentBeforeSignOut(who);
      } catch {
        unsent = 0;
      }
      if (unsent > 0 && !window.confirm(signOutWarning(unsent))) return false;
    }
    clearRegisterDraft();
    await endSession();
    if (who) {
      try {
        await syncManager.endSessionOf(who);
      } catch (err) {
        console.error("Could not clear the signed-out person's queue:", err);
      }
    }
    return true;
  }, [endSession]);

  // Delegates to the same single-flight `doRefresh` the axios interceptor and
  // `authStore.ts` use (ADR 0164, item 2/3) — this used to be a fourth,
  // independent refresh implementation with its own copy of the
  // houseAccessEnded/503 rules, and could fire its own `POST /auth/refresh`
  // at the same moment the interceptor did.
  //
  // `doRefresh` returns `null` for three different reasons — a genuinely
  // refused refresh token, a kept-session 503, or a houseAccessEnded redirect
  // that already stored a new (no-house) pair and navigated away — and only
  // the first should sign this context out. `doRefresh` removes the stored
  // refresh token itself on (and only on) that first case, so checking for
  // its absence afterward tells the three apart without needing its own copy
  // of the HTTP status logic.
  const refreshTokenFn = useCallback(async () => {
    const hadRefreshToken = !!localStorage.getItem("refreshToken");
    if (!hadRefreshToken) {
      await endSession();
      return;
    }
    const accessToken = await doRefresh();
    if (accessToken) {
      api.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`;
      return;
    }
    if (!localStorage.getItem("refreshToken")) {
      await endSession();
    }
  }, [endSession]);

  const clearError = useCallback(() => setError(null), []);

  const value: AuthContextType = {
    refreshUser,
    user,
    loading,
    houseResolved: !loading && (user === null || branchesRead),
    error,
    clearError,
    activeRestaurantId,
    activeRole,
    availableRestaurants,
    setActiveRestaurantId,
    login,
    register,
    registerAccount,
    registerAccountWithGoogle,
    createFirstHouse,
    registerRestaurant,
    joinViaInvite,
    loginWithGoogle,
    signInWithSession,
    loginWithMicrosoft,
    resolveSignInMethods,
    logout,
    refreshToken: refreshTokenFn,
    refreshBranches,
    isAuthenticated: !!user,
    meBusy,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

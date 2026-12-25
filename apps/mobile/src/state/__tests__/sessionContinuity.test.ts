/**
 * What must NOT end a session, and what a phone knows when it opens with an
 * expired token or no signal. The client is the real one: whether a person is
 * signed out is decided between the two modules.
 */
jest.mock("expo-secure-store", () => {
  const values = new Map<string, string>();
  return {
    values,
    getItemAsync: jest.fn(async (k: string) => values.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void values.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void values.delete(k)),
  };
});
jest.mock("@/config", () => ({ API_URL: "https://example.invalid/api" }));
jest.mock("@/lib/queryClient", () => ({ clearPersistedQueries: jest.fn() }));
import * as SecureStore from "expo-secure-store";
import { clearPersistedQueries } from "@/lib/queryClient";
import { api } from "@/api/client";
import { statusOf } from "@/auth/outcomes";
import { onSessionEnd, refreshAccessToken, useSession } from "../session";

const store = (SecureStore as unknown as { values: Map<string, string> }).values;
const alice = {
  id: "alice",
  email: "a@example.com",
  restaurantId: "r1",
  role: "owner",
};

type Reply = { status: number; body?: unknown } | "offline";
let routes: Record<string, (init: RequestInit) => Reply>;
let calls: string[];

const reply = (r: Reply) => {
  if (r === "offline") throw new TypeError("Network request failed");
  return {
    ok: r.status < 400,
    status: r.status,
    json: async () => r.body ?? {},
    text: async () => JSON.stringify(r.body ?? {}),
  };
};
const bearer = (init: RequestInit) =>
  (init.headers as Record<string, string>).Authorization;
const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};

beforeEach(() => {
  jest.clearAllMocks();
  store.clear();
  store.set("wineops_access_token", "old");
  store.set("wineops_refresh_token", "refresh");
  calls = [];
  routes = {};
  global.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace("https://example.invalid/api", "");
    calls.push(path);
    return reply(routes[path]?.(init) ?? { status: 200 });
  }) as unknown as typeof fetch;
  useSession.setState({
    status: "signedIn",
    user: alice,
    accessToken: "old",
    generation: useSession.getState().generation + 1,
  });
});

describe("a refresh with no verdict keeps the person signed in", () => {
  it.each<[string, Reply]>([
    ["no signal", "offline"],
    ["a gateway that could not read", { status: 503 }],
    ["the shared rate limit", { status: 429 }],
    ["a gateway that is restarting", { status: 404 }],
    ["a guest wifi that blocks it", { status: 403 }],
  ])("%s", async (_name, answer) => {
    routes["/stock"] = () => ({ status: 401 });
    routes["/auth/refresh"] = () => answer;
    await expect(api("/stock")).rejects.toThrow(/Couldn't reach Mudavym/);
    expect(useSession.getState()).toMatchObject({ status: "signedIn", user: alice });
    expect(store.get("wineops_refresh_token")).toBe("refresh");
    expect(clearPersistedQueries).not.toHaveBeenCalled();
  });

  it("but a refused one signs out", async () => {
    routes["/stock"] = () => ({ status: 401 });
    routes["/auth/refresh"] = () => ({ status: 401 });
    await expect(api("/stock")).rejects.toThrow(/Session expired/);
    expect(useSession.getState().status).toBe("signedOut");
  });
});

it("says a write that timed out may have been saved, and only a write", async () => {
  global.fetch = jest.fn(
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  ) as unknown as typeof fetch;
  await expect(api("/stock", { method: "POST", timeoutMs: 1 })).rejects.toThrow(
    /may have been saved/,
  );
  await expect(
    api("/stock", { method: "POST", timeoutMs: 1, idempotencyKey: "k" }),
  ).rejects.toThrow(/Couldn't reach Mudavym/);
  await expect(api("/stock", { timeoutMs: 1 })).rejects.toThrow(/Couldn't reach Mudavym/);
});

it("renews once for six requests that expire together", async () => {
  routes["/stock"] = (init) =>
    bearer(init) === "Bearer new" ? { status: 200 } : { status: 401 };
  routes["/auth/refresh"] = () => ({ status: 200, body: { accessToken: "new" } });
  await Promise.all(Array.from({ length: 6 }, () => api("/stock")));
  expect(calls.filter((c) => c === "/auth/refresh")).toHaveLength(1);
});

it("leaves a wrong answer while signed out alone", async () => {
  useSession.setState({ status: "signedOut", user: null, accessToken: null });
  routes["/auth/verify-email"] = () => ({
    status: 401,
    body: { message: "Sign in first" },
  });
  await expect(api("/auth/verify-email", { method: "POST" })).rejects.toMatchObject(
    { status: 401, message: "Sign in first" },
  );
  expect(calls).toEqual(["/auth/verify-email"]);
});

describe("opening the app", () => {
  const open = async () => {
    useSession.setState({ status: "booting", user: null, accessToken: null });
    await useSession.getState().hydrate();
    await settle();
  };

  it("renews an expired token and still learns who this is", async () => {
    routes["/auth/me"] = (init) =>
      bearer(init) === "Bearer new"
        ? { status: 200, body: { user: alice } }
        : { status: 401 };
    routes["/auth/refresh"] = () => ({ status: 200, body: { accessToken: "new" } });
    await open();
    expect(useSession.getState()).toMatchObject({
      status: "locked",
      accessToken: "new",
      user: alice,
    });
  });

  it("knows the person with no signal", async () => {
    store.set("wineops_session_user", JSON.stringify(alice));
    routes["/auth/me"] = () => "offline";
    await open();
    expect(useSession.getState()).toMatchObject({ status: "locked", user: alice });
  });

  it("signs out when the server refuses the session", async () => {
    routes["/auth/me"] = () => ({ status: 401 });
    routes["/auth/refresh"] = () => ({ status: 401 });
    await open();
    expect(useSession.getState().status).toBe("signedOut");
    expect(store.size).toBe(0);
  });
});

it("drops the house at once when the refresh says access to it ended", async () => {
  routes["/auth/refresh"] = () => ({
    status: 200,
    body: { accessToken: "new", houseAccessEnded: { restaurantId: "r1" } },
  });
  await refreshAccessToken();
  const { user, status } = useSession.getState();
  expect(status).toBe("signedIn");
  expect(user).toMatchObject({ id: "alice" });
  expect(user?.restaurantId).toBeUndefined();
  expect(user?.role).toBeUndefined();
  expect(clearPersistedQueries).toHaveBeenCalled();
});

it("reports a wrong password with its status, not as a dead network", async () => {
  routes["/auth/login"] = () => ({ status: 401, body: { message: "Unauthorized" } });
  const error = await useSession
    .getState()
    .signIn("a@example.com", "nope")
    .catch((e: unknown) => e);
  expect(statusOf(error)).toBe(401);
});

describe("ending a session", () => {
  afterEach(() => onSessionEnd(async () => {}));

  it("runs the last job with the ending token, then logs out", async () => {
    onSessionEnd(async (token) => {
      calls.push(`job:${token}`);
    });
    await useSession.getState().signOut();
    await settle();
    expect(calls).toEqual(["job:old", "/auth/logout"]);
  });

  it("clears the phone without waiting for a job that hangs", async () => {
    onSessionEnd(() => new Promise(() => {}));
    jest.useFakeTimers();
    try {
      await useSession.getState().signOut();
      expect(useSession.getState().status).toBe("signedOut");
      expect(store.has("wineops_refresh_token")).toBe(false);
      expect(calls).toEqual([]);
      jest.advanceTimersByTime(3_000);
      await settle();
      expect(calls).toEqual(["/auth/logout"]);
    } finally {
      jest.useRealTimers();
    }
  });
});

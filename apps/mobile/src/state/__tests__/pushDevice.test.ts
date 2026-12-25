jest.mock("react-native", () => ({ Platform: { OS: "ios" } }));
jest.mock("expo-device", () => ({ isDevice: true }));
jest.mock("expo-constants", () => ({ __esModule: true, default: {} }));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  unregisterForNotificationsAsync: jest.fn(async () => undefined),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: "ExpoPushToken[a]" })),
}));
jest.mock("@/config", () => ({ API_URL: "https://example.invalid/api" }));
jest.mock("@/design/tokens", () => ({ color: {} }));
jest.mock("@/api/client", () => ({ api: jest.fn() }));
jest.mock("@/lib/mmkv", () => {
  const values = new Map<string, string>();
  return {
    storage: {
      values,
      getString: (k: string) => values.get(k),
      set: (k: string, v: string) => values.set(k, v),
      delete: (k: string) => values.delete(k),
    },
  };
});
jest.mock("../session", () => ({ onSessionEnd: jest.fn() }));
import * as Notifications from "expo-notifications";
import { api } from "@/api/client";
import { storage } from "@/lib/mmkv";
import {
  disablePush,
  dropPushDevice,
  enablePush,
  pushState,
  syncPush,
} from "../pushDevice";
import { onSessionEnd } from "../session";

const hooked = (onSessionEnd as jest.Mock).mock.calls[0]?.[0];
const DEVICE = "/mobile/devices/ExpoPushToken%5Ba%5D";
const permission = (now: string, asked = now) => {
  (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({ status: now });
  (Notifications.requestPermissionsAsync as jest.Mock).mockResolvedValue({
    status: asked,
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  (storage as unknown as { values: Map<string, string> }).values.clear();
  (api as jest.Mock).mockResolvedValue({});
  permission("granted");
});

it("is on only once the server holds the device", async () => {
  await expect(enablePush("alice")).resolves.toBe("on");
  await expect(pushState("alice")).resolves.toBe("on");
  // Another person on this phone never said yes.
  await expect(pushState("bob")).resolves.toBe("off");
});

it("says why it is not on", async () => {
  permission("undetermined", "denied");
  await expect(enablePush("alice")).resolves.toBe("denied");
  expect(api).not.toHaveBeenCalled();
  permission("granted");
  (api as jest.Mock).mockRejectedValue(new Error("offline"));
  await expect(enablePush("alice")).resolves.toBe("failed");
  await expect(pushState("alice")).resolves.toBe("off");
});

it("stays on when the server could not be told to stop", async () => {
  await enablePush("alice");
  (api as jest.Mock).mockRejectedValue(new Error("offline"));
  await expect(disablePush("alice")).resolves.toBe(false);
  await expect(pushState("alice")).resolves.toBe("on");
});

it("unregisters after a restart, from what is on disk", async () => {
  await enablePush("alice");
  (Notifications.getExpoPushTokenAsync as jest.Mock).mockRejectedValueOnce(
    new Error("offline"),
  );
  await expect(disablePush("alice")).resolves.toBe(true);
  expect(api).toHaveBeenLastCalledWith(DEVICE, { method: "DELETE" });
});

it("drops the device on every sign-out, with the ending session's token", async () => {
  expect(hooked).toBe(dropPushDevice);
  await enablePush("alice");
  global.fetch = jest.fn().mockResolvedValue({ ok: true });
  await dropPushDevice("alice-token");
  expect(fetch).toHaveBeenCalledWith(
    `https://example.invalid/api${DEVICE}`,
    expect.objectContaining({
      method: "DELETE",
      headers: { Authorization: "Bearer alice-token" },
    }),
  );
  expect(Notifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
});

it.each([
  ["no signal", () => Promise.reject(new Error("offline"))],
  ["an expired token", () => Promise.resolve({ ok: false, status: 401 })],
])("silences this phone itself at sign-out with %s", async (_name, answer) => {
  await enablePush("alice");
  global.fetch = jest.fn(answer) as unknown as typeof fetch;
  await dropPushDevice("alice-token");
  expect(Notifications.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
});

it("leaves the next person's registration alone when the last sign-out ends late", async () => {
  await enablePush("alice");
  global.fetch = jest.fn(async () => {
    await enablePush("bob");
    throw new Error("timed out");
  }) as unknown as typeof fetch;
  await dropPushDevice("alice-token");
  expect(Notifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
});

it("registers again for the same person's next session, and never prompts", async () => {
  await syncPush("alice");
  expect(api).not.toHaveBeenCalled();
  await enablePush("alice");
  (api as jest.Mock).mockClear();
  await syncPush("alice");
  expect(api).toHaveBeenCalledWith(
    "/mobile/devices",
    expect.objectContaining({ method: "POST" }),
  );
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

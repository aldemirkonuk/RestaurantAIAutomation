import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import { api } from "@/api/client";
import { API_URL } from "@/config";
import { color } from "@/design/tokens";
import { storage } from "@/lib/mmkv";
import { onSessionEnd } from "./session";

/**
 * Whether THIS phone receives a person's alerts.
 *
 * The push token is kept on disk, not in a variable: after a restart the app
 * must still know what to unregister, or a phone someone signed out of keeps
 * showing the house's alerts on its lock screen.
 */

const TOKEN_KEY = "push:token";
const wantedKey = (userId: string) => `push:wanted:${userId}`;

export type PushResult = "on" | "denied" | "unsupported" | "failed";

/** The person's last answer on this phone, if they gave one. */
function pushWanted(userId: string): boolean {
  return storage.getString(wantedKey(userId)) === "1";
}

/** What this phone does now: "blocked" when wanted but the phone refuses. */
export async function pushState(
  userId: string,
): Promise<"on" | "off" | "blocked"> {
  if (!pushWanted(userId)) return "off";
  const granted = await Notifications.getPermissionsAsync()
    .then(({ status }) => status === "granted")
    .catch(() => false);
  return granted ? "on" : "blocked";
}

async function expoToken(): Promise<string> {
  const projectId =
    Constants.easConfig?.projectId ??
    (Constants.expoConfig as any)?.extra?.eas?.projectId;
  const { data } = await Notifications.getExpoPushTokenAsync(
    projectId ? { projectId } : undefined,
  );
  return data;
}

let registrations = 0;

async function register(): Promise<void> {
  registrations += 1;
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Mudavym",
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: color.wineStrong,
    });
  }
  const token = await expoToken();
  await api("/mobile/devices", {
    method: "POST",
    body: {
      expoPushToken: token,
      platform: Platform.OS,
      appVersion: Constants.expoConfig?.version,
    },
  });
  storage.set(TOKEN_KEY, token);
}

/** Turn alerts on, asking for permission. "on" only once the server has it. */
export async function enablePush(userId: string): Promise<PushResult> {
  if (!Device.isDevice) return "unsupported";
  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== "granted") return "denied";
    await register();
    storage.set(wantedKey(userId), "1");
    return "on";
  } catch {
    return "failed";
  }
}

/** Turn alerts off. False when the server could not be told, so they go on. */
export async function disablePush(userId: string): Promise<boolean> {
  try {
    const token = storage.getString(TOKEN_KEY) ?? (await expoToken());
    await api(`/mobile/devices/${encodeURIComponent(token)}`, {
      method: "DELETE",
    });
    storage.delete(TOKEN_KEY);
    storage.set(wantedKey(userId), "0");
    return true;
  } catch {
    return false;
  }
}

/**
 * Register again for whoever is signed in now, in the house they are in now:
 * sign-out removed the row, and the row names one house. Never prompts.
 */
export async function syncPush(userId: string): Promise<void> {
  if (!Device.isDevice || !pushWanted(userId)) return;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status === "granted") await register();
  } catch {
    /* tried again at the next sign-in or launch */
  }
}

/**
 * Runs with the ending session's own token, before the server logs it out.
 * When the server cannot be told (offline, or that token has expired), the
 * phone gives up its own push registration instead.
 */
export async function dropPushDevice(accessToken: string): Promise<void> {
  if (!Device.isDevice) return;
  const before = registrations;
  if (await removeFromServer(accessToken).catch(() => false)) return;
  // Someone who signed in meanwhile may have registered this phone again.
  if (registrations !== before) return;
  await Notifications.unregisterForNotificationsAsync();
}

/** False when the server did not confirm; true also when nothing was there. */
async function removeFromServer(accessToken: string): Promise<boolean> {
  let token = storage.getString(TOKEN_KEY);
  if (!token) {
    // Registered by a version that kept no copy: ask Expo for the same token.
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") return true;
    token = await expoToken();
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const res = await fetch(
      `${API_URL}/mobile/devices/${encodeURIComponent(token)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: controller.signal,
      },
    );
    if (res.ok) storage.delete(TOKEN_KEY);
    return res.ok;
  } finally {
    clearTimeout(timer);
  }
}

onSessionEnd(dropPushDevice);

/** A tapped notification is followed once, and forgotten by the phone. */
const responseListeners: Array<(r: unknown) => void> = [];
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: () => ({ remove: () => {} }),
  addNotificationResponseReceivedListener: (fn: (r: unknown) => void) => {
    responseListeners.push(fn);
    return { remove: () => {} };
  },
  getLastNotificationResponseAsync: jest.fn(),
  clearLastNotificationResponseAsync: jest.fn(async () => {}),
}));
jest.mock("@/lib/queryClient", () => ({ queryClient: { invalidateQueries: jest.fn() } }));
jest.mock("@/api/queries", () => ({ feedKey: ["feed"], pulseKey: ["pulse"] }));
import * as Notifications from "expo-notifications";
import { attachPushListeners } from "../push";

const tap = (id: string) => ({
  notification: { request: { identifier: id, content: { data: {} } } },
});
const last = Notifications.getLastNotificationResponseAsync as jest.Mock;

it("opens the tap that started the app, once, and clears it", async () => {
  last.mockResolvedValue(tap("n1"));
  const go = jest.fn();
  attachPushListeners(go);
  await new Promise((r) => setTimeout(r));
  expect(go).toHaveBeenCalledTimes(1);
  expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);

  // Attached again after an unlock, with the phone still answering the same tap.
  attachPushListeners(go);
  await new Promise((r) => setTimeout(r));
  expect(go).toHaveBeenCalledTimes(1);

  responseListeners[responseListeners.length - 1](tap("n2"));
  expect(go).toHaveBeenCalledTimes(2);
  expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(2);
});

it("clears nothing when no notification was tapped", async () => {
  last.mockResolvedValue(null);
  (Notifications.clearLastNotificationResponseAsync as jest.Mock).mockClear();
  attachPushListeners(jest.fn());
  await new Promise((r) => setTimeout(r));
  expect(Notifications.clearLastNotificationResponseAsync).not.toHaveBeenCalled();
});

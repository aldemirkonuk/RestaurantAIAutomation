import * as Notifications from "expo-notifications";
import { queryClient } from "@/lib/queryClient";
import { feedKey, pulseKey } from "@/api/queries";
import { routeForNotificationData } from "@/lib/notificationRoute";

/** The last tap already followed, so re-attaching does not follow it again. */
let followedTap: string | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

/**
 * Cache-warm on every incoming push so the feed is fresh before open, and
 * deep-link when one is tapped.
 *
 * Also handles the cold-start case: a notification tapped while the app was
 * dead is delivered through `getLastNotificationResponseAsync`, not through
 * the response listener, so without it the tap is silently lost.
 */
export function attachPushListeners(onNavigate: (route: string) => void): () => void {
  const received = Notifications.addNotificationReceivedListener(() => {
    queryClient.invalidateQueries({ queryKey: [...feedKey] });
    queryClient.invalidateQueries({ queryKey: [...pulseKey] });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  });
  const follow = (res: Notifications.NotificationResponse) => {
    const { identifier, content } = res.notification.request;
    // The listeners attach again after every unlock, and the platform keeps
    // answering with the same last tap.
    if (identifier === followedTap) return;
    followedTap = identifier;
    // The platform keeps this tap across restarts; the next launch must open
    // on Today, not on last week's alert.
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    onNavigate(
      routeForNotificationData((content.data ?? {}) as Record<string, any>),
    );
  };
  const response =
    Notifications.addNotificationResponseReceivedListener(follow);

  let cancelled = false;
  Notifications.getLastNotificationResponseAsync()
    .then((res) => {
      if (!cancelled && res) follow(res);
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    received.remove();
    response.remove();
  };
}

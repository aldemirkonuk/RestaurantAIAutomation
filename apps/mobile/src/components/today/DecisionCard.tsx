import React, { useCallback, useEffect, useRef } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { AppText } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, radius, space } from "@/design/tokens";
import { GRACE_MS, spring } from "@/design/motion";
import { haptic } from "@/design/haptics";
import { feedKey, notificationsKey, pulseKey } from "@/api/queries";
import { useOutbox } from "@/state/outbox";
import { useFeedLocal } from "@/state/feedLocal";
import { useSession } from "@/state/session";
import type { FeedItem } from "@/api/types";
import { cardView, liveEntryFor, type CardAct } from "./feedView";

interface DecisionCardProps {
  item: FeedItem;
  /** The top card carries the screen's one filled button. */
  lead?: boolean;
  onHidden: (item: FeedItem) => void;
}

/**
 * One decision. "Counts match" books a delivery, so it runs the Ledger Fold:
 * the card creases and a line drains for 8s (Undo un-creases it, nothing was
 * sent), then it folds closed as the send fires. Orders and vendor replies are
 * approved on their own screens, behind their own hold.
 *
 * What the card shows comes from the outbox entry, not from the tap: the entry
 * is on disk and the card is not, so a card that was scrolled away or reopened
 * without signal still knows its action is on the way.
 */
export function DecisionCard({ item, lead = false, onHidden }: DecisionCardProps) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const userId = useSession((s) => s.user?.id);
  const restaurantId = useSession((s) => s.user?.restaurantId);
  const live = useOutbox((s) => liveEntryFor(s.entries, item.id, { userId, restaurantId }));
  const holding = live?.status === "holding";
  const sending = live != null && !holding;

  // Fold progress: 0 = flat, 0.1 = creased (holding), 1 = folded away.
  const fold = useSharedValue(0);
  const graceX = useSharedValue(1);
  const lastEntry = useRef<string | null>(null);
  const folding = useRef(false);

  const handleFolded = useCallback(() => {
    const entry = useOutbox.getState().entries.find((e) => e.id === lastEntry.current);
    // The server can refuse before the fold ends; the card must come back.
    folding.current = false;
    if (entry?.status === "failed") {
      fold.value = withSpring(0, spring.settle);
      haptic.warn();
      return;
    }
    useFeedLocal.getState().markCleared();
    onHidden(item);
  }, [fold, item, onHidden]);

  const foldAway = useCallback(
    (ms: number) => {
      folding.current = true;
      fold.value = withTiming(
        1,
        { duration: ms, easing: Easing.bezier(0.5, 0, 0.9, 0.4) },
        (done) => {
          if (done) runOnJS(handleFolded)();
        },
      );
    },
    [fold, handleFolded],
  );

  const liveId = live?.id;
  const holdUntil = live?.holdUntil ?? 0;
  useEffect(() => {
    if (!liveId || !holding) return;
    lastEntry.current = liveId;
    const left = Math.max(0, holdUntil - Date.now());
    fold.value = withSpring(0.1, spring.gentle);
    if (!reduced) {
      graceX.value = left / GRACE_MS;
      graceX.value = withTiming(0, { duration: left, easing: Easing.linear });
    }
    const timer = setTimeout(() => {
      haptic.commit();
      foldAway(380);
    }, left);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveId, holding]);

  // An action resumed from disk has no fold of its own: file the card away
  // when its entry leaves the queue without a refusal.
  const wasSending = useRef<string | null>(null);
  useEffect(() => {
    if (sending && liveId) {
      if (!folding.current) wasSending.current = liveId;
      return;
    }
    const id = wasSending.current;
    if (!id || liveId) return;
    wasSending.current = null;
    if (!useOutbox.getState().entries.some((e) => e.id === id)) onHidden(item);
  }, [sending, liveId, item, onHidden]);

  const undo = () => {
    if (!liveId || !useOutbox.getState().undo(liveId)) return;
    folding.current = false;
    fold.value = withSpring(0, spring.settle);
    graceX.value = 1;
    haptic.tick();
  };

  const queue = (
    path: string,
    label: string,
    graceMs: number,
    method: "POST" | "PATCH",
    body?: unknown,
  ) => {
    lastEntry.current = useOutbox.getState().enqueue({
      path,
      method,
      body,
      label,
      graceMs,
      invalidate: [
        [...feedKey],
        [...pulseKey],
        [...notificationsKey],
        ["orders"],
        ["inventory"],
      ],
      feedItemId: item.id,
    });
  };

  const run = (act: CardAct) => {
    if (live) return;
    if (act === "open") return open();
    if (act === "confirmCount") {
      queue(
        `/procurement/orders/${item.orderId}/verify-receipt`,
        "Receipt verified",
        GRACE_MS,
        "POST",
        { adjustments: [] },
      );
      return;
    }
    queue(`/notifications/${item.notificationId}/read`, "Alert cleared", 0, "PATCH");
    haptic.confirm();
    foldAway(240);
  };

  const open = () => {
    if (live || !item.orderId) return;
    if (item.kind === "draft_approval") {
      router.push({
        pathname: "/draft/[orderId]",
        params: { orderId: item.orderId, feedItemId: item.id },
      });
    } else if (item.kind === "receipt_verification") {
      router.push({
        pathname: "/cellar/receive/[orderId]",
        params: { orderId: item.orderId, feedItemId: item.id },
      });
    } else {
      router.push({ pathname: "/supply/[id]", params: { id: item.orderId } });
    }
  };

  const cardStyle = useAnimatedStyle(() => {
    const f = fold.value;
    return {
      opacity: 1 - Math.max(0, (f - 0.15) / 0.85),
      transform: [
        { perspective: 900 },
        { rotateX: `${-f * 82}deg` },
        { scale: 1 - f * 0.04 },
      ],
    };
  });
  const shadowStyle = useAnimatedStyle(() => ({ opacity: fold.value * 0.5 }));
  const graceLineStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: graceX.value }],
  }));

  const view = cardView(item);
  const urgent = item.priority === "critical";

  return (
    <Animated.View style={[{ transformOrigin: "top" }, cardStyle]}>
      {/* Not one accessible element: that would hide the buttons inside it
          from a screen reader. The buttons carry the same destinations. */}
      <PressableScale
        accessible={false}
        onPress={open}
        hapticTick={false}
        disabled={live != null || !view.opens}
        style={{
          backgroundColor: color.surface,
          borderRadius: radius.card,
          borderWidth: 1,
          borderColor: holding ? color.seal : color.hairline,
          marginHorizontal: space.lg,
          marginBottom: space.md,
          overflow: "hidden",
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: color.wineDeep,
              zIndex: 2,
            },
            shadowStyle,
          ]}
        />

        <View style={{ padding: space.lg, gap: space.xs }}>
          <AppText variant="caption" tone={urgent ? "danger" : "tertiary"}>
            {view.label}
            {urgent ? "  ·  needs you now" : ""}
          </AppText>
          <AppText variant={item.wineName ? "wineName" : "headline"}>
            {item.wineName ?? item.title}
          </AppText>
          {item.subtitle ? (
            <AppText variant="footnote" tone="secondary" numberOfLines={3}>
              {item.subtitle}
            </AppText>
          ) : null}

          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: space.sm,
              marginTop: space.md,
            }}
          >
            {holding ? (
              <Button
                label="Undo"
                kind="tinted"
                accessibilityHint="Stops it before anything is sent"
                onPress={undo}
              />
            ) : sending ? (
              <AppText variant="footnote" tone="tertiary" accessibilityLiveRegion="polite">
                Waiting to send. It goes out by itself.
              </AppText>
            ) : (
              <>
                {view.primary ? (
                  <Button
                    label={view.primary.label}
                    kind={lead ? "primary" : "tinted"}
                    accessibilityHint={item.wineName ?? item.title}
                    onPress={() => run(view.primary!.act)}
                  />
                ) : (
                  <AppText variant="footnote" tone="tertiary">
                    Answer this one on the web.
                  </AppText>
                )}
                {view.secondary ? (
                  <Button
                    label={view.secondary.label}
                    kind="quiet"
                    accessibilityHint={item.wineName ?? item.title}
                    onPress={() => run(view.secondary!.act)}
                  />
                ) : null}
              </>
            )}
          </View>
        </View>

        {holding ? (
          <Animated.View
            style={[
              { height: 3, backgroundColor: color.seal, transformOrigin: "left" },
              graceLineStyle,
            ]}
          />
        ) : null}
      </PressableScale>
    </Animated.View>
  );
}

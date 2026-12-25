import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, View } from "react-native";
import { useRouter } from "expo-router";
import Animated, { LinearTransition } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { IconButton } from "@/components/ui/IconButton";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card, Screen } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  EmptyState,
  ErrorState,
  FreshnessLabel,
} from "@/components/ui/StateViews";
import { usePullRefresh } from "@/components/ui/usePullRefresh";
import { PulseStrip } from "@/components/today/PulseStrip";
import { DecisionCard } from "@/components/today/DecisionCard";
import { FeedZero } from "@/components/today/FeedZero";
import {
  itemKey,
  pinHidden,
  restore,
  todayHeadline,
  visibleItems,
} from "@/components/today/feedView";
import { rise } from "@/design/enter";
import { color, radius, space, touchTarget } from "@/design/tokens";
import { useFeed, useTodayPulse, useUnreadCount } from "@/api/queries";
import { useFeedLocal } from "@/state/feedLocal";
import { useOutbox } from "@/state/outbox";
import { useSession } from "@/state/session";
import type { FeedItem } from "@/api/types";
import { TipStrip } from "@/guidance/TipStrip";
import { useGuidanceOptional } from "@/guidance/GuidanceProvider";
import { trackGuidance } from "@/guidance/analytics";

/** Sediment Settle — remaining cards drift down and settle after a removal. */
const sedimentTransition = LinearTransition.springify()
  .damping(30)
  .stiffness(180)
  .mass(1.1);

export default function TodayScreen() {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const status = useSession((s) => s.status);
  const guidance = useGuidanceOptional();

  /**
   * A signed-in account with no restaurant has nothing to show here — every
   * query on this screen is scoped to a restaurant that does not exist, so the
   * tab loads forever and explains nothing.
   *
   * `/no-access` is the screen that explains it. On web the route exists and
   * *nothing routes to it* (`no-access.md` §9: "Orphaned"); porting that as-is
   * would have added a second orphan, so mobile gives it the caller web never
   * had. Ten of the ten production restaurants have owners, but six are
   * owner-only, so an invited-but-unattached account is a real state.
   */
  //
  // [ADR 0164, 2026-09-18: a session in no house is also a person with several
  // houses who has not chosen one, or whose house just ended. It goes to the
  // chooser, which sends someone with no house at all on to /no-access.]
  useEffect(() => {
    if (status === "signedIn" && user && !user.restaurantId) {
      router.replace("/choose-house" as never);
    }
  }, [status, user, router]);
  const { data, isError, refetch, dataUpdatedAt } = useFeed();
  const pulse = useTodayPulse();
  const pull = usePullRefresh(refetch, pulse.refetch);
  // Undefined when it was never read: the bell then says no count at all.
  const unread = useUnreadCount().data;
  const showActivateBanner =
    !!guidance &&
    guidance.onboarding !== null &&
    !guidance.onboarding.menu_uploaded &&
    !guidance.onboarding.completed_at;
  const hidden = useFeedLocal((s) => s.hidden);
  const clearedThisSession = useFeedLocal((s) => s.clearedThisSession);
  const entries = useOutbox((s) => s.entries);

  // Cards filed away here; the server's list catches up on the next read.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const onHidden = useCallback((item: FeedItem) => {
    setGone((prev) => new Set(prev).add(itemKey(item)));
  }, []);

  // A permanent server rejection resurrects its card with a warning row.
  const legacyQueueCount = entries.filter(
    (e) => !e.actorUserId || !e.restaurantId,
  ).length;
  const failed = entries.filter(
    (e) =>
      e.status === "failed" &&
      e.actorUserId === user?.id &&
      e.restaurantId === user?.restaurantId,
  );
  const failedIds = failed.map((f) => f.id).join();
  useEffect(() => {
    const refused = failed.flatMap((f) => f.feedItemId ?? []);
    if (!refused.length) return;
    refused.forEach((id) => useFeedLocal.getState().unhide(id));
    setGone((prev) => restore(prev, refused));
  }, [failedIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // hidden = items being handled outside their card (e.g. the receive screen).
  const pins = useRef<Record<string, string>>({});
  pins.current = pinHidden(data?.items ?? [], hidden, pins.current);
  const items = visibleItems(data?.items ?? [], gone, pins.current);
  const headline = todayHeadline({
    known: !!data,
    failed: isError,
    count: items.length,
  });

  // Feed Zero fires when the last visible decision leaves — once per session.
  const [showZero, setShowZero] = useState(false);
  const firedZero = useRef(false);
  const prevCount = useRef(0);
  const read = !!data;
  useEffect(() => {
    // Changing house empties the list too, and clears nobody's shift.
    if (!read) prevCount.current = 0;
    if (prevCount.current > 0 && items.length === 0 && !firedZero.current) {
      firedZero.current = true;
      setShowZero(true);
    }
    prevCount.current = items.length;
  }, [items.length, read]);

  const greeting = (() => {
    const h = new Date().getHours();
    const name = user?.name ? `, ${user.name.split(" ")[0]}` : "";
    if (h < 11) return `Morning${name}`;
    if (h < 17) return `Afternoon${name}`;
    return `Evening${name}`;
  })();

  return (
    <Screen>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: space.lg,
          paddingRight: space.sm,
          paddingTop: space.xs,
        }}
      >
        <AppText variant="footnote" tone="tertiary" style={{ flex: 1 }}>
          {greeting}
        </AppText>
        <IconButton
          icon={unread ? "notifications" : "notifications-outline"}
          label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          tint={unread ? color.seal : color.inkSecondary}
          badge={unread}
          onPress={() => router.push("/notifications")}
        />
        <IconButton
          icon="book-outline"
          label="Help"
          onPress={() => {
            trackGuidance("learn_opened", { mode: "today" });
            router.push("/help");
          }}
        />
        <IconButton
          icon="person-circle-outline"
          label="Settings"
          size={24}
          onPress={() => router.push("/settings")}
        />
      </View>

      <Animated.FlatList
        data={items}
        keyExtractor={itemKey}
        itemLayoutAnimation={sedimentTransition}
        refreshControl={
          <RefreshControl
            {...pull}
            tintColor={color.seal}
            colors={[color.seal]}
          />
        }
        ListHeaderComponent={
          <>
            <View
              style={{
                paddingHorizontal: space.lg,
                paddingTop: space.xs,
                paddingBottom: space.lg,
              }}
            >
              {headline ? (
                <AppText variant="heading">{headline}</AppText>
              ) : isError ? (
                <AppText variant="heading">Today</AppText>
              ) : (
                <Skeleton width={230} height={30} />
              )}
              <FreshnessLabel
                updatedAt={dataUpdatedAt || null}
                failed={isError && !!data}
                align="left"
              />
            </View>
            {legacyQueueCount > 0 ? (
              <Card
                style={{
                  marginHorizontal: space.lg,
                  marginBottom: space.md,
                  backgroundColor: color.warningTint,
                }}
              >
                <AppText variant="footnote" tone="warning">
                  {legacyQueueCount === 1
                    ? "One action saved by an older app was not sent."
                    : `${legacyQueueCount} actions saved by an older app were not sent.`}{" "}
                  The phone does not know whose they were. Check the original
                  records before doing them again.
                </AppText>
              </Card>
            ) : null}
            <PulseStrip />
            <TipStrip pageId="dashboard" />
            {showActivateBanner ? (
              <PressableScale
                onPress={() => router.push("/get-started")}
                style={{
                  marginHorizontal: space.lg,
                  marginBottom: space.md,
                  padding: space.md,
                  borderRadius: radius.control,
                  backgroundColor: color.wineTint,
                  borderWidth: 1,
                  borderColor: color.wineTintStrong,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space.sm,
                }}
              >
                <Ionicons
                  name="rocket-outline"
                  size={20}
                  color={color.wineStrong}
                />
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyMedium">Finish setup</AppText>
                  <AppText variant="caption" tone="secondary">
                    Bring in your wine list when you have a minute.
                  </AppText>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={color.inkQuaternary}
                />
              </PressableScale>
            ) : null}
            {failed.length > 0 ? (
              <View
                style={{
                  marginHorizontal: space.lg,
                  marginBottom: space.md,
                  gap: space.sm,
                }}
              >
                {failed.map((f) => (
                  <View
                    key={f.id}
                    style={{
                      backgroundColor: color.dangerTint,
                      borderRadius: radius.control,
                      padding: space.md,
                      paddingRight: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: space.sm }}>
                      {/* "didn't go through" is FALSE for an already-done entry:
                          the house did it, someone else got there first, and the
                          409 says who and when (founder, 2026-09-05, batch 46). */}
                      <AppText variant="footnote" tone="danger">
                        {f.alreadyDone
                          ? `${f.label} — already done`
                          : `${f.label} didn't go through`}
                      </AppText>
                      {f.lastError ? (
                        // Three lines fit "Delivered on … by … , 12 bottles
                        // booked in.", the whole answer a receiver came for.
                        <AppText
                          variant="caption"
                          tone="tertiary"
                          numberOfLines={3}
                        >
                          {f.lastError}
                        </AppText>
                      ) : null}
                    </View>
                    <PressableScale
                      onPress={() => useOutbox.getState().dismissFailed(f.id)}
                      accessibilityLabel={`Dismiss: ${f.label}`}
                      style={{
                        width: touchTarget,
                        height: touchTarget,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons
                        name="close"
                        size={18}
                        color={color.inkTertiary}
                      />
                    </PressableScale>
                  </View>
                ))}
              </View>
            ) : null}
          </>
        }
        renderItem={({ item, index }) => (
          <Animated.View
            // Only the first screenful arrives; cards scrolled back to do not.
            entering={index < 5 ? rise(index) : undefined}
          >
            <DecisionCard item={item} lead={index === 0} onHidden={onHidden} />
          </Animated.View>
        )}
        ListEmptyComponent={
          !data && !isError ? (
            <View
              style={{ paddingHorizontal: space.lg, gap: space.md }}
              accessibilityLabel="Reading what needs you"
            >
              {[0, 1, 2].map((i) => (
                <Card key={i} style={{ gap: space.sm }}>
                  <Skeleton width={80} height={11} />
                  <Skeleton width={220} height={18} />
                  <Skeleton width={160} height={13} />
                </Card>
              ))}
            </View>
          ) : isError ? (
            <ErrorState
              title="Could not read what needs you"
              message="Check your connection. Anything you already did is saved and will be sent."
              onAction={() => refetch()}
            />
          ) : (
            <EmptyState
              title="All caught up"
              message="Orders, deliveries and alerts appear here as they come in."
            />
          )
        }
        contentContainerStyle={{ paddingBottom: space.huge }}
        showsVerticalScrollIndicator={false}
      />

      {showZero ? (
        <FeedZero
          clearedCount={clearedThisSession}
          onDone={() => setShowZero(false)}
        />
      ) : null}
    </Screen>
  );
}

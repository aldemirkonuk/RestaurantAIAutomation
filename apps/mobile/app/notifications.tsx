import React, { useMemo, useState } from "react";
import { Alert, RefreshControl, View } from "react-native";
import Animated, { LinearTransition } from "react-native-reanimated";
import { Stack, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { PressableScale } from "@/components/ui/PressableScale";
import { Hairline, Screen } from "@/components/ui/Screen";
import { RowSkeletons } from "@/components/ui/RowSkeletons";
import { EmptyState, ErrorState, FreshnessLabel } from "@/components/ui/StateViews";
import { usePullRefresh } from "@/components/ui/usePullRefresh";
import { inboxRows, rowMeta } from "@/components/today/inboxView";
import { rise } from "@/design/enter";
import { duration } from "@/design/motion";
import { haptic } from "@/design/haptics";
import { color, font, radius, space, touchTarget } from "@/design/tokens";
import {
  useNotificationActions,
  useNotifications,
  type InboxFilter,
} from "@/api/queries";
import { ApiError } from "@/api/client";
import { routeForActionUrl } from "@/lib/notificationRoute";
import type { AppNotification } from "@/api/types";

const TABS: Array<{ key: InboxFilter; label: string }> = [
  { key: "unread", label: "Unread" },
  { key: "read", label: "Read" },
  { key: "archived", label: "Archived" },
];

/** The busy key of "Mark all read"; every other key is a notification id. */
const ALL = "all";

const PRIORITY_TONE: Record<string, string> = {
  critical: color.danger,
  high: color.warning,
  medium: color.inkTertiary,
  low: color.inkQuaternary,
};

function NotificationRow({
  item,
  filter,
  busy,
  deleting,
  onOpen,
  onRead,
  onUnread,
  onArchive,
  onDelete,
}: {
  item: AppNotification;
  filter: InboxFilter;
  /** One of its actions is on its way: no second tap. */
  busy: boolean;
  deleting: boolean;
  onOpen: () => void;
  /** Each returns its work, so the button that was pressed says it is waiting. */
  onRead: () => Promise<void>;
  onUnread: () => Promise<void>;
  onArchive: () => Promise<void>;
  onDelete: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const destination = routeForActionUrl(item.actionUrl);
  const dot = PRIORITY_TONE[String(item.priority ?? "medium")] ?? color.inkTertiary;

  return (
    <View style={{ backgroundColor: color.surface }}>
      <PressableScale
        row
        onPress={() => {
          setExpanded((v) => !v);
        }}
        accessibilityState={{ expanded }}
        accessibilityHint={expanded ? "Hides the actions" : "Shows the actions"}
        style={{
          flexDirection: "row",
          gap: space.md,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
        }}
      >
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            marginTop: 6,
            backgroundColor: filter === "unread" ? dot : "transparent",
            borderWidth: filter === "unread" ? 0 : 1,
            borderColor: color.fillStrong,
          }}
        />
        <View style={{ flex: 1, gap: space.xs }}>
          <AppText
            variant={filter === "unread" ? "bodyMedium" : "body"}
            numberOfLines={expanded ? undefined : 1}
          >
            {item.title}
          </AppText>
          <AppText
            variant="footnote"
            tone="secondary"
            numberOfLines={expanded ? undefined : 2}
          >
            {item.message}
          </AppText>
          <AppText
            variant="caption"
            tone={filter === "unread" && item.priority === "critical" ? "danger" : "tertiary"}
          >
            {rowMeta(item, Date.now())}
          </AppText>
        </View>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={16}
          color={color.inkQuaternary}
          style={{ marginTop: space.xs }}
        />
      </PressableScale>

      {expanded ? (
        <Animated.View
          entering={rise()}
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: space.sm,
            paddingHorizontal: space.lg,
            paddingBottom: space.md,
            paddingLeft: space.lg + 8 + space.md,
          }}
        >
          {destination ? (
            <Button
              label={item.actionLabel || "Open"}
              kind="primary"
              disabled={busy}
              onPress={onOpen}
            />
          ) : null}
          {filter === "unread" ? (
            <Button label="Mark read" busyLabel="Marking…" disabled={busy} onPress={onRead} />
          ) : (
            <Button label="Mark unread" busyLabel="Marking…" disabled={busy} onPress={onUnread} />
          )}
          {filter !== "archived" ? (
            <Button label="Archive" busyLabel="Archiving…" disabled={busy} onPress={onArchive} />
          ) : null}
          <Button
            label="Delete"
            busyLabel="Deleting…"
            kind="danger"
            busy={deleting}
            disabled={busy}
            onPress={onDelete}
          />
        </Animated.View>
      ) : null}
      <Hairline inset={space.lg} />
    </View>
  );
}

export default function NotificationsScreen() {
  const router = useRouter();
  const [filter, setFilter] = useState<InboxFilter>("unread");
  const {
    data,
    isError,
    refetch,
    dataUpdatedAt,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useNotifications(filter);
  const actions = useNotificationActions();
  const pull = usePullRefresh(refetch);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  const items = useMemo(() => inboxRows(data?.pages), [data]);

  /** `useNotificationActions` never queues these, so a failure is said here. */
  const act = async (id: string, what: string, run: () => Promise<unknown>) => {
    if (busy.has(id)) return;
    setBusy((prev) => new Set(prev).add(id));
    setRefusal(null);
    try {
      await run();
      haptic.confirm();
    } catch (error) {
      haptic.warn();
      // The server's own reason, when it gave one.
      const why = error instanceof ApiError && error.status < 500 ? ` ${error.message}` : "";
      setRefusal(`Could not ${what}.${why} Try again.`);
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const open = (item: AppNotification) => {
    const destination = routeForActionUrl(item.actionUrl);
    if (!destination) return;
    if (item.status === "unread")
      void act(item.id, "mark it read", () => actions.markRead.mutateAsync(item.id));
    router.push(destination as any);
  };

  const confirmDelete = (item: AppNotification) => {
    Alert.alert("Delete notification?", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          setDeleting(item.id);
          void act(item.id, "delete it", () => actions.remove.mutateAsync(item.id)).finally(() =>
            setDeleting(null),
          );
        },
      },
    ]);
  };

  return (
    <Screen edgeTop={false}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: "Notifications",
          headerStyle: { backgroundColor: color.surface },
          headerTitleStyle: {
            fontFamily: font.sansSemiBold,
            fontSize: 17,
            color: color.ink,
          },
          headerLeft: () => (
            <IconButton icon="close" label="Close" size={24} onPress={() => router.back()} />
          ),
          headerRight: () =>
            filter === "unread" && items.length > 0 ? (
              <View style={{ paddingRight: space.sm }}>
                <Button
                  kind="plain"
                  label="Mark all read"
                  busyLabel="Marking…"
                  disabled={busy.has(ALL)}
                  onPress={() =>
                    act(ALL, "mark them read", () => actions.markAllRead.mutateAsync())
                  }
                />
              </View>
            ) : null,
        }}
      />

      <View
        style={{
          flexDirection: "row",
          gap: space.sm,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
        }}
      >
        {TABS.map((t) => {
          const active = filter === t.key;
          return (
            <PressableScale
              key={t.key}
              onPress={() => {
                setRefusal(null);
                setFilter(t.key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={{
                paddingHorizontal: space.lg,
                minHeight: touchTarget,
                justifyContent: "center",
                borderRadius: radius.pill,
                backgroundColor: active ? color.wine : color.surface,
                borderWidth: 1,
                borderColor: active ? color.wine : color.hairline,
              }}
            >
              <AppText variant="bodyMedium" tone={active ? "onWine" : "secondary"}>
                {t.label}
              </AppText>
            </PressableScale>
          );
        })}
      </View>

      {refusal ? (
        <AppText
          variant="footnote"
          tone="danger"
          accessibilityLiveRegion="assertive"
          style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}
        >
          {refusal}
        </AppText>
      ) : null}

      {!data && !isError ? (
        <>
          <FreshnessLabel updatedAt={null} />
          <RowSkeletons count={6} label="Reading your notifications" />
        </>
      ) : !data ? (
        <ErrorState
          title="Could not read your notifications"
          message="Check your connection and try again."
          onAction={() => refetch()}
        />
      ) : (
        <Animated.FlatList
          itemLayoutAnimation={LinearTransition.duration(duration.base)}
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl {...pull} tintColor={color.seal} colors={[color.seal]} />
          }
          contentContainerStyle={{ paddingBottom: space.huge }}
          ListHeaderComponent={
            <FreshnessLabel
              updatedAt={dataUpdatedAt || null}
              failed={isError && !isFetchNextPageError}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title={
                filter === "unread"
                  ? "No unread notifications"
                  : filter === "read"
                    ? "Nothing read yet"
                    : "Nothing archived"
              }
            />
          }
          ListFooterComponent={
            hasNextPage ? (
              <View style={{ padding: space.lg, gap: space.sm }}>
                {isFetchNextPageError ? (
                  <AppText variant="footnote" tone="danger" align="center">
                    The older ones could not be read.
                  </AppText>
                ) : null}
                <Button
                  label={isFetchingNextPage ? "Reading older ones" : "Show older"}
                  disabled={isFetchingNextPage}
                  onPress={() => fetchNextPage()}
                />
              </View>
            ) : null
          }
          renderItem={({ item }) => (
            <NotificationRow
              item={item}
              filter={filter}
              busy={busy.has(item.id) || busy.has(ALL)}
              deleting={deleting === item.id}
              onOpen={() => open(item)}
              onRead={() =>
                act(item.id, "mark it read", () => actions.markRead.mutateAsync(item.id))
              }
              onUnread={() =>
                act(item.id, "mark it unread", () => actions.markUnread.mutateAsync(item.id))
              }
              onArchive={() =>
                act(item.id, "archive it", () => actions.archive.mutateAsync(item.id))
              }
              onDelete={() => confirmDelete(item)}
            />
          )}
        />
      )}
    </Screen>
  );
}

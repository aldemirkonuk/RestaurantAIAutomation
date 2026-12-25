import React, { useCallback, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card, Hairline, Screen } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/StateViews";
import { STATUS_LABEL } from "@/components/supply/OrderRow";
import { OrderApprovalSeal } from "@/components/supply/OrderApprovalSeal";
import { QueuedNote } from "@/components/supply/QueuedNote";
import { color, radius, space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { feedKey, useOrder, useOrderConversations } from "@/api/queries";
import { useOrderQueue, useOutbox } from "@/state/outbox";
import {
  orderAmount,
  orderQuantityWords,
  threadLines,
  type ThreadLine,
} from "@/lib/orderWords";
import { readShelfReceived } from "@/lib/shelfReceived";
import { usePullRefresh } from "@/components/ui/usePullRefresh";

const TIMELINE = ["PENDING", "APPROVED", "CONFIRMED", "DELIVERED", "COMPLETED"];
const THREAD_SHOWN = 12;

/** Where the order stands, or null for one that ended without completing. */
function timelineIndex(status: string): number | null {
  if (status === "APPROVAL_NEEDED" || status === "NEGOTIATING") return 0;
  if (status === "IN_TRANSIT") return 2;
  if (status === "PARTIALLY_RECEIVED") return 3;
  const i = TIMELINE.indexOf(status);
  return i === -1 ? null : i;
}

export default function OrderDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: order, isLoading, isError, refetch } = useOrder(id);
  const thread = useOrderConversations(id);
  const queue = useOrderQueue(id);
  const [notSaved, setNotSaved] = useState(false);
  const pull = usePullRefresh(refetch, thread.refetch);

  const approved = useCallback(() => {
    void refetch();
  }, [refetch]);

  const waiting = queue.filter((e) => e.status !== "failed");
  const arriving = waiting.some((e) => e.path.endsWith("/deliver"));
  const counted = waiting.some((e) => e.path.endsWith("/verify-receipt"));

  const markDelivered = () => {
    if (!order || arriving) return;
    try {
      useOutbox.getState().enqueue({
        path: `/procurement/orders/${order.id}/deliver`,
        label: "Marked delivered",
        invalidate: [
          [...feedKey],
          ["orders", "pending"],
          ["orders", "history"],
          ["orders", "item", order.id],
        ],
      });
      setNotSaved(false);
      haptic.confirm();
    } catch {
      setNotSaved(true);
      haptic.warn();
    }
  };

  if (isError && !order) {
    return (
      <Screen>
        <ErrorState title="Couldn't load this order" onAction={() => refetch()} />
      </Screen>
    );
  }

  const canApprove =
    order && ["PENDING", "APPROVAL_NEEDED"].includes(order.status);
  const canDeliver =
    order &&
    !arriving &&
    ["APPROVED", "CONFIRMED", "IN_TRANSIT"].includes(order.status);
  // The queue sends "delivered" before the count, so the count need not wait
  // for signal.
  const canReceive =
    order &&
    !counted &&
    (arriving || ["DELIVERED", "PARTIALLY_RECEIVED"].includes(order.status));
  const step = order ? timelineIndex(order.status) : null;
  const amount = order ? orderAmount(order) : null;
  const shelf = readShelfReceived(order?.received);

  return (
    <Screen>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          gap: space.sm,
        }}
      >
        <PressableScale
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={{ padding: space.md }}
        >
          <Ionicons name="chevron-back" size={24} color={color.inkSecondary} />
        </PressableScale>
        <AppText variant="caption" tone="tertiary">
          {order?.orderNumber ?? "Order"}
        </AppText>
      </View>

      <ScrollView
        contentContainerStyle={{
          padding: space.lg,
          gap: space.md,
          paddingBottom: space.huge,
        }}
        refreshControl={
          <RefreshControl
            {...pull}
            tintColor={color.wine}
          />
        }
      >
        {isLoading && !order ? (
          <Card style={{ gap: space.md }}>
            <Skeleton width={220} height={22} />
            <Skeleton width={140} height={14} />
          </Card>
        ) : order ? (
          <>
            <Card style={{ gap: space.lg, overflow: "hidden" }}>
              <View style={{ gap: space.xs }}>
                <AppText variant="caption" tone="wine">
                  {STATUS_LABEL[order.status] ?? order.status}
                </AppText>
                {order.wineName ? (
                  <AppText variant="wineName">{order.wineName}</AppText>
                ) : (
                  <AppText variant="headline">
                    {order.orderNumber ?? "Order"}
                  </AppText>
                )}
                {order.providerName ? (
                  <AppText variant="footnote" tone="secondary">
                    {order.providerName}
                  </AppText>
                ) : null}
                <AppText variant="footnote" tone="secondary">
                  {[orderQuantityWords(order), amount]
                    .filter(Boolean)
                    .join("  ·  ")}
                </AppText>
                {shelf ? (
                  <AppText variant="footnote" tone="secondary">
                    {shelf.readable
                      ? `On the shelf: ${shelf.words}`
                      : "What is on the shelf could not be read."}
                  </AppText>
                ) : null}
              </View>

              {step !== null ? <Timeline step={step} /> : null}

              <QueuedNote entries={queue} />

              {canApprove ? (
                <OrderApprovalSeal orderId={order.id} onApproved={approved} />
              ) : null}
              {canReceive ? (
                <BigButton
                  label="Count it in"
                  primary
                  onPress={() =>
                    router.push({
                      pathname: "/cellar/receive/[orderId]",
                      params: { orderId: order.id },
                    })
                  }
                />
              ) : null}
              {canDeliver ? (
                <BigButton label="It arrived" onPress={markDelivered} />
              ) : null}
              {notSaved && canDeliver ? (
                <AppText
                  variant="footnote"
                  tone="danger"
                  accessibilityLiveRegion="assertive"
                >
                  Not saved. This phone could not keep it. Free some space, then
                  tap again.
                </AppText>
              ) : null}
            </Card>

            <VendorThread
              lines={thread.data ? threadLines(thread.data) : null}
              failed={thread.isError}
              onRetry={() => void thread.refetch()}
            />
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

function Timeline({ step }: { step: number }) {
  return (
    <View
      accessible
      accessibilityLabel={`Step ${step + 1} of ${TIMELINE.length}`}
      style={{ flexDirection: "row", alignItems: "center" }}
    >
      {TIMELINE.map((s, i) => (
        <React.Fragment key={s}>
          {i > 0 ? (
            <View
              style={{
                flex: 1,
                height: 2,
                backgroundColor: i <= step ? color.wine : color.fillStrong,
              }}
            />
          ) : null}
          <View
            style={{
              width: i === step ? 10 : 8,
              height: i === step ? 10 : 8,
              borderRadius: 5,
              backgroundColor: i <= step ? color.wine : color.fillStrong,
            }}
          />
        </React.Fragment>
      ))}
    </View>
  );
}

function BigButton({
  label,
  primary,
  onPress,
}: {
  label: string;
  primary?: boolean;
  onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      style={{
        backgroundColor: primary ? color.wine : color.fill,
        borderRadius: radius.control,
        minHeight: 56,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <AppText variant="bodyMedium" tone={primary ? "onWine" : "primary"}>
        {label}
      </AppText>
    </PressableScale>
  );
}

function VendorThread({
  lines,
  failed,
  onRetry,
}: {
  lines: ThreadLine[] | null;
  failed: boolean;
  onRetry: () => void;
}) {
  if (!lines) {
    return failed ? (
      <Card style={{ gap: space.xs }}>
        <AppText variant="footnote" tone="secondary">
          The vendor thread could not be read.
        </AppText>
        <PressableScale
          onPress={onRetry}
          accessibilityRole="button"
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <AppText variant="bodyMedium" tone="wine">
            Try again
          </AppText>
        </PressableScale>
      </Card>
    ) : null;
  }
  if (!lines.length) return null;
  return (
    <Card style={{ gap: space.sm }}>
      <AppText variant="caption" tone="tertiary">
        {lines.length > THREAD_SHOWN
          ? `Vendor thread, latest ${THREAD_SHOWN} of ${lines.length}`
          : "Vendor thread, newest first"}
      </AppText>
      {failed ? (
        <AppText variant="caption" tone="warning">
          Newer letters could not be read just now.
        </AppText>
      ) : null}
      {lines.slice(0, THREAD_SHOWN).map((line, i) => (
        <View key={line.id}>
          {i > 0 ? <Hairline /> : null}
          <View style={{ paddingVertical: space.sm, gap: 2 }}>
            <AppText variant="caption" tone={line.ours ? "wine" : "tertiary"}>
              {[
                line.who,
                line.at
                  ? new Date(line.at).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })
                  : null,
              ]
                .filter(Boolean)
                .join("  ·  ")}
            </AppText>
            {line.notSent ? (
              <AppText variant="caption" tone="warning">
                {line.notSent}
              </AppText>
            ) : null}
            <AppText
              variant="footnote"
              tone={line.text ? "primary" : "tertiary"}
              numberOfLines={4}
            >
              {line.text ?? "No text was kept for this letter."}
            </AppText>
          </View>
        </View>
      ))}
    </Card>
  );
}

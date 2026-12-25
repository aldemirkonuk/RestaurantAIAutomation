import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import Animated from "react-native-reanimated";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card, Hairline, Screen } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState, UnreadLine } from "@/components/ui/StateViews";
import { ThumbButton } from "@/components/cellar/receiving/controls";
import { STATUS_LABEL } from "@/components/supply/OrderRow";
import { OrderApprovalSeal } from "@/components/supply/OrderApprovalSeal";
import { OrderPapers } from "@/components/supply/OrderPapers";
import { QueuedNote } from "@/components/supply/QueuedNote";
import { color, space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { rise } from "@/design/enter";
import { feedKey, useOrder, useOrderConversations, useOrderPapers } from "@/api/queries";
import { useOrderQueue, useOutbox } from "@/state/outbox";
import { queueOutcome } from "@/lib/queueOutcome";
import {
  arrivalWords,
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
  const papers = useOrderPapers(id);
  const queue = useOrderQueue(id);
  const [notSaved, setNotSaved] = useState(false);
  const pull = usePullRefresh(refetch, papers.refetch, thread.refetch);

  const approved = useCallback(() => {
    void refetch();
  }, [refetch]);

  const waiting = queue.filter((e) => e.status !== "failed");
  const arriving = waiting.some((e) => e.path.endsWith("/deliver"));
  const counted = waiting.some((e) => e.path.endsWith("/verify-receipt"));

  // Felt when the server answers, not when the button is touched.
  const watched = useRef<string[]>([]);
  useEffect(() => {
    const { done, refused, watch } = queueOutcome(watched.current, queue);
    watched.current = watch;
    if (refused.length) haptic.warn();
    else if (done.length) haptic.confirm();
  }, [queue]);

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
  const arrival = order ? arrivalWords(order) : null;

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
                {arrival ? (
                  <AppText variant="footnote" tone={arrival.passed ? "warning" : "secondary"}>
                    {arrival.long}
                  </AppText>
                ) : null}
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
                <ThumbButton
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
                <ThumbButton label="It arrived" onPress={markDelivered} />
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

            {/* Both together: one landing above the other would push it down. */}
            {(papers.isPending && !papers.isError) || (thread.isPending && !thread.isError) ? (
              <Card style={{ gap: space.sm }}>
                <Skeleton width={110} height={12} />
                <Skeleton width={220} height={16} />
              </Card>
            ) : (
              <Animated.View entering={rise()} style={{ gap: space.md }}>
                <OrderPapers
                  papers={papers.data}
                  failed={papers.isError}
                  reload={papers.refetch}
                />
                <VendorThread
                  lines={thread.data ? threadLines(thread.data) : null}
                  failed={thread.isError}
                  onRetry={() => thread.refetch()}
                />
              </Animated.View>
            )}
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

function VendorThread({
  lines,
  failed,
  onRetry,
}: {
  lines: ThreadLine[] | null;
  failed: boolean;
  onRetry: () => Promise<unknown>;
}) {
  if (!lines) {
    return failed ? (
      <Card>
        <UnreadLine what="The vendor thread" onRetry={onRetry} />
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
          <View style={{ paddingVertical: space.sm, gap: space.xs }}>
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

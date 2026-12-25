import React from "react";
import { View } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, space } from "@/design/tokens";
import type { ProcurementOrder } from "@/api/types";
import { arrivalWords, orderAmount, orderQuantityWords } from "@/lib/orderWords";

export const STATUS_LABEL: Record<string, string> = {
  PENDING: "Awaiting approval",
  APPROVAL_NEEDED: "Awaiting approval",
  NEGOTIATING: "Negotiating",
  APPROVED: "Approved",
  CONFIRMED: "Confirmed",
  IN_TRANSIT: "On its way",
  DELIVERED: "Delivered, count it in",
  PARTIALLY_RECEIVED: "Part received",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  REJECTED: "Rejected",
  FAILED: "Failed",
};

const STATUS_TONE: Record<string, string> = {
  PENDING: color.wine,
  APPROVAL_NEEDED: color.wine,
  NEGOTIATING: color.warning,
  APPROVED: color.success,
  CONFIRMED: color.success,
  IN_TRANSIT: color.warning,
  DELIVERED: color.warning,
  PARTIALLY_RECEIVED: color.warning,
  COMPLETED: color.inkQuaternary,
  CANCELLED: color.inkQuaternary,
  REJECTED: color.danger,
  FAILED: color.danger,
};

/** Under the words, past the 6pt status dot and its gap. */
const ARRIVAL_INSET = 6 + space.sm;

export function OrderRow({
  order,
  onPress,
}: {
  order: ProcurementOrder;
  onPress: () => void;
}) {
  const tone = STATUS_TONE[order.status] ?? color.inkQuaternary;
  const amount = orderAmount(order);
  const quantity = orderQuantityWords(order);
  const arrival = arrivalWords(order);

  return (
    <PressableScale
      row
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: color.surface,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        borderBottomWidth: 1,
        borderBottomColor: color.hairline,
      }}
    >
      <View style={{ flex: 1, paddingRight: space.md }}>
        {order.wineName ? (
          <AppText variant="wineName" numberOfLines={1} style={{ fontSize: 17, lineHeight: 22 }}>
            {order.wineName}
          </AppText>
        ) : (
          <AppText variant="headline" numberOfLines={1}>
            {order.orderNumber ?? "Order"}
          </AppText>
        )}
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.sm, marginTop: space.xs }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, marginTop: 6, backgroundColor: tone }} />
          <AppText variant="caption" tone="tertiary" style={{ flex: 1 }}>
            {STATUS_LABEL[order.status] ?? order.status}
            {quantity ? `  ·  ${quantity}` : ""}
          </AppText>
        </View>
        {arrival ? (
          <AppText
            variant="caption"
            tone={arrival.passed ? "warning" : "tertiary"}
            style={{ marginLeft: ARRIVAL_INSET }}
          >
            {arrival.short}
          </AppText>
        ) : null}
      </View>
      {amount ? (
        <AppText variant="bodyMedium" style={{ fontVariant: ["tabular-nums"] }}>
          {amount}
        </AppText>
      ) : null}
    </PressableScale>
  );
}

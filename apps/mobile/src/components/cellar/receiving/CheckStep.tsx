import React from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card, Hairline } from "@/components/ui/Screen";
import { color, radius, space } from "@/design/tokens";
import { money, verdictTone } from "@/lib/invoiceMatch";
import type { ReceivingDraft, ReceivingStep } from "@/lib/receivingDraft";
import { whatHappensNext, type ReceivingFigures } from "@/lib/receivingRequest";
import type { Change } from "./CountStep";
import { Field } from "./controls";

export function CheckStep({
  draft,
  figures,
  change,
  goTo,
}: {
  draft: ReceivingDraft;
  figures: ReceivingFigures;
  change: Change;
  goTo: (step: ReceivingStep) => void;
}) {
  const tone = verdictTone(figures.match.verdict);
  const pages = draft.pages.length + draft.pagesSent;
  const rows: Array<{ step: ReceivingStep; label: string; value: string }> = [
    {
      step: "count",
      label: "Good",
      value: `${draft.accepted ?? "–"} of ${figures.orderedBottles ?? "–"}`,
    },
    {
      step: "rejected",
      label: "Rejected",
      value: draft.rejected
        ? `${draft.rejected}, ${draft.rejectedReason.trim() || "no reason yet"}`
        : "None",
    },
    {
      step: "paper",
      label: "Invoice",
      value:
        [
          pages ? `${pages} ${pages === 1 ? "photo" : "photos"}` : null,
          draft.invoiceQty != null ? `${draft.invoiceQty} billed` : null,
          figures.invoiceUnitPrice != null &&
          Number.isFinite(figures.invoiceUnitPrice)
            ? `${money(figures.invoiceUnitPrice, draft.currency)} a bottle`
            : null,
        ]
          .filter(Boolean)
          .join(", ") || "None yet",
    },
  ];
  return (
    <>
      <Card style={{ gap: 0 }}>
        {rows.map((row, i) => (
          <View key={row.step}>
            {i > 0 ? <Hairline /> : null}
            <PressableScale
              onPress={() => goTo(row.step)}
              accessibilityRole="button"
              accessibilityLabel={`${row.label}: ${row.value}. Change`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                minHeight: 56,
                gap: space.md,
              }}
            >
              <AppText variant="body" tone="secondary" style={{ width: 76 }}>
                {row.label}
              </AppText>
              <AppText variant="headline" style={{ flex: 1 }}>
                {row.value}
              </AppText>
              <Ionicons name="pencil" size={16} color={color.inkTertiary} />
            </PressableScale>
          </View>
        ))}
      </Card>
      <View
        style={{
          backgroundColor: tone.bg,
          borderRadius: radius.control,
          padding: space.md,
          gap: space.xs,
        }}
      >
        <AppText variant="bodyMedium" style={{ color: tone.text }}>
          {tone.label}
        </AppText>
        <AppText variant="footnote" tone="secondary">
          {figures.match.summary}
        </AppText>
        <AppText variant="footnote" tone="secondary">
          {whatHappensNext(draft, figures.match)}
        </AppText>
      </View>
      <Card>
        <Field
          label="Note (optional)"
          value={draft.note}
          onChangeText={(note) => change(() => ({ note }))}
          maxLength={500}
        />
      </Card>
    </>
  );
}

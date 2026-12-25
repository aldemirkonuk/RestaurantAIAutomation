import React from "react";
import { View } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { Card } from "@/components/ui/Screen";
import { space } from "@/design/tokens";
import type { ReceivingDraft } from "@/lib/receivingDraft";
import type { ReceivingFigures } from "@/lib/receivingRequest";
import type { Change } from "./CountStep";
import { BigCount, Chip, Field, ThumbButton } from "./controls";

const REASONS = ["Broken", "Leaking", "Wrong wine", "Wrong vintage", "Too warm"];

export function RejectedStep({
  draft,
  figures,
  change,
}: {
  draft: ReceivingDraft;
  figures: ReceivingFigures;
  change: Change;
}) {
  const carried = draft.base?.rejected ?? 0;
  const before = figures.startRejected;
  const door = figures.doorRejected;
  return (
    <>
      <Card style={{ alignItems: "center", gap: space.xs }}>
        <AppText variant="footnote" tone="secondary" align="center">
          Bottles you refuse
        </AppText>
        <BigCount
          label="Rejected bottles"
          value={draft.rejected}
          onChange={(n) => change(() => ({ rejected: n ?? 0 }))}
        />
        <AppText variant="caption" tone="tertiary" align="center">
          Not part of the {draft.accepted ?? 0} good ones.
        </AppText>
        {before > 0 ? (
          <AppText variant="footnote" tone="warning" align="center">
            {carried > 0
              ? `Starts at the ${carried} an earlier count refused.`
              : `An earlier count refused ${before}. This count replaces it.`}
          </AppText>
        ) : null}
        {door > 0 ? (
          <AppText variant="footnote" tone="warning" align="center">
            {door} refused at the door {door === 1 ? "is" : "are"} already
            recorded. Do not add {door === 1 ? "it" : "them"} again.
          </AppText>
        ) : null}
      </Card>
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <ThumbButton
          flex={1}
          label="− 1"
          hint="One rejected bottle less"
          disabled={draft.rejected <= 0}
          onPress={() =>
            change((d) => ({ rejected: Math.max(0, d.rejected - 1) }))
          }
        />
        <ThumbButton
          flex={1}
          label="+ 1"
          hint="One rejected bottle more"
          onPress={() => change((d) => ({ rejected: d.rejected + 1 }))}
        />
      </View>
      {draft.rejected > 0 ? (
        <Card style={{ gap: space.md }}>
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}
          >
            {REASONS.map((reason) => (
              <Chip
                key={reason}
                label={reason}
                selected={draft.rejectedReason === reason}
                onPress={() => change(() => ({ rejectedReason: reason }))}
              />
            ))}
          </View>
          <Field
            label="Why"
            value={draft.rejectedReason}
            onChangeText={(rejectedReason) => change(() => ({ rejectedReason }))}
            maxLength={300}
          />
          <AppText variant="caption" tone="tertiary">
            They never enter stock. They are tracked as a credit.
          </AppText>
        </Card>
      ) : null}
    </>
  );
}

import React, { useState } from "react";
import { View } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { CapsuleSweep } from "@/components/cellar/CapsuleSweep";
import { Card } from "@/components/ui/Screen";
import { space } from "@/design/tokens";
import type { ReceivingDraft } from "@/lib/receivingDraft";
import { withBase, type ReceivingFigures } from "@/lib/receivingRequest";
import { BottleScanner } from "./BottleScanner";
import { BigCount, ThumbButton } from "./controls";

export type Change = (
  next: (draft: ReceivingDraft) => Partial<ReceivingDraft>,
) => void;

export function CountStep({
  draft,
  figures,
  change,
}: {
  draft: ReceivingDraft;
  figures: ReceivingFigures;
  change: Change;
}) {
  const [scanning, setScanning] = useState(false);
  const [sweep, setSweep] = useState(0);
  const start = draft.base?.good ?? 0;
  const ordered = figures.orderedBottles ?? 0;
  const pack = figures.packSize;

  const add = (n: number) =>
    change((d) => ({ accepted: Math.max(0, (d.accepted ?? start) + n) }));

  const over = draft.accepted != null && draft.accepted - ordered;

  if (figures.needsBase)
    return <WhatIsCounted figures={figures} change={change} />;

  return (
    <>
      <CapsuleSweep sweepKey={sweep}>
        <Card style={{ alignItems: "center", gap: space.xs }}>
          <AppText variant="footnote" tone="secondary" align="center">
            {start > 0
              ? `Good bottles for the whole order, with the ${start} from before`
              : draft.base
                ? "All good bottles of this order, counted from zero"
                : "Good bottles that arrived"}
          </AppText>
          <BigCount
            label="Good bottles"
            value={draft.accepted}
            onChange={(accepted) => change(() => ({ accepted }))}
          />
          <AppText variant="footnote" tone="secondary">
            of {ordered} ordered
          </AppText>
          {over && over > 0 ? (
            <AppText variant="bodyMedium" tone="warning">
              {over} more than ordered
            </AppText>
          ) : null}
          {figures.note ? (
            <AppText variant="caption" tone="tertiary" align="center">
              {figures.note}
            </AppText>
          ) : null}
        </Card>
      </CapsuleSweep>

      {scanning ? (
        <BottleScanner
          codes={draft.codes}
          onBottle={(codes) => {
            setSweep((n) => n + 1);
            change((d) => ({ accepted: (d.accepted ?? start) + 1, codes }));
          }}
          onClose={() => setScanning(false)}
        />
      ) : null}

      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <ThumbButton
            flex={1}
            label="− 1"
            hint="One bottle less"
            disabled={!draft.accepted}
            onPress={() => add(-1)}
          />
          <ThumbButton
            flex={1}
            label="+ 1"
            hint="One bottle more"
            onPress={() => add(1)}
          />
          {pack ? (
            <ThumbButton
              flex={1}
              label={`+ ${pack}`}
              hint={`One full case of ${pack} more`}
              onPress={() => add(pack)}
            />
          ) : null}
        </View>
        {!scanning ? (
          <ThumbButton
            label="Scan bottles one by one"
            onPress={() => setScanning(true)}
          />
        ) : null}
        {ordered > 0 && draft.accepted !== ordered && !scanning ? (
          <ThumbButton
            label={`I counted all ${ordered}`}
            onPress={() => change(() => ({ accepted: ordered }))}
          />
        ) : null}
        {draft.base ? (
          <ThumbButton
            label={
              start > 0 ? "I am counting the same bottles" : "This is another truck"
            }
            onPress={() =>
              change((d) => withBase(d, figures, start > 0 ? "again" : "more"))
            }
          />
        ) : null}
      </View>
    </>
  );
}

/** The server takes the order's total, so a recount and a second truck differ. */
function WhatIsCounted({
  figures,
  change,
}: {
  figures: ReceivingFigures;
  change: Change;
}) {
  const good = figures.startBottles ?? 0;
  return (
    <Card style={{ gap: space.md }}>
      <AppText variant="headline">
        {`Already recorded for this order: ${good} good${
          figures.startRejected > 0
            ? `, ${figures.startRejected} rejected`
            : ""
        }. What are you counting?`}
      </AppText>
      <ThumbButton
        label="The same bottles again"
        onPress={() => change((d) => withBase(d, figures, "again"))}
      />
      <ThumbButton
        label="Another truck"
        onPress={() => change((d) => withBase(d, figures, "more"))}
      />
      {figures.countedBefore ? (
        <ThumbButton
          label="Nothing new, only the invoice"
          onPress={() => change((d) => withBase(d, figures, "paper"))}
        />
      ) : null}
    </Card>
  );
}

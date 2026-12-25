import React, { useState } from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card, Hairline } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { UnreadLine } from "@/components/ui/StateViews";
import { readPaperAgain, usePaper } from "@/api/queries";
import type { ListedPaper } from "@/api/types";
import { haptic } from "@/design/haptics";
import { color, space, touchTarget } from "@/design/tokens";
import {
  isUnreadPaper,
  paperLines,
  paperStanding,
  paperTitle,
  readAgainRefusal,
} from "@/lib/papers";

/** The vendor's papers filed on one order. A press opens a paper's lines. */
export function OrderPapers({
  papers,
  failed,
  reload,
}: {
  papers: ListedPaper[] | undefined;
  failed: boolean;
  reload: () => Promise<unknown>;
}) {
  if (!papers)
    return failed ? (
      <Card>
        <UnreadLine what="The papers of this order" onRetry={reload} />
      </Card>
    ) : null;
  if (!papers.length) return null;
  return (
    <Card style={{ gap: space.xs }}>
      <AppText variant="caption" tone="tertiary" accessibilityRole="header">
        {papers.length === 1 ? "Vendor paper" : "Vendor papers"}
      </AppText>
      {failed ? (
        <AppText variant="caption" tone="warning">
          Could not refresh just now.
        </AppText>
      ) : null}
      {papers.map((paper, i) => (
        <View key={paper.id}>
          {i > 0 ? <Hairline /> : null}
          <Paper paper={paper} reload={reload} />
        </View>
      ))}
    </Card>
  );
}

function Paper({ paper, reload }: { paper: ListedPaper; reload: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [read, setRead] = useState(false);
  const unread = isUnreadPaper(paper);

  const again = async () => {
    setRefused(null);
    try {
      await readPaperAgain(paper.id);
      haptic.confirm();
      setRead(true);
      await reload();
    } catch (error) {
      const said = readAgainRefusal(error);
      haptic.warn();
      setRefused(said.words);
      if (said.reload) await reload();
    }
  };

  const head = (
    <View style={{ flex: 1 }}>
      <AppText variant="bodyMedium">{paperTitle(paper)}</AppText>
      <AppText variant="footnote" tone={unread ? "warning" : "secondary"}>
        {paperStanding(paper)}
      </AppText>
    </View>
  );
  const row = {
    minHeight: touchTarget,
    paddingVertical: space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  } as const;

  return (
    <>
      {unread ? (
        <View style={row}>
          {head}
          <Button
            kind="tinted"
            label="Read again"
            busyLabel="Reading…"
            accessibilityHint="Reads the kept photo again. It can take a minute."
            onPress={again}
          />
        </View>
      ) : (
        <PressableScale
          row
          onPress={() => setOpen((v) => !v)}
          accessibilityState={{ expanded: open }}
          accessibilityHint={open ? "Hides its lines" : "Shows its lines"}
          style={row}
        >
          {head}
          <Ionicons
            name={open ? "chevron-up" : "chevron-down"}
            size={16}
            color={color.inkQuaternary}
          />
        </PressableScale>
      )}
      {refused ? (
        <AppText
          variant="footnote"
          tone="danger"
          accessibilityLiveRegion="assertive"
          style={{ paddingBottom: space.sm }}
        >
          {refused}
        </AppText>
      ) : read && !unread ? (
        <AppText
          variant="footnote"
          tone="success"
          accessibilityLiveRegion="polite"
          style={{ paddingBottom: space.sm }}
        >
          Read now.
        </AppText>
      ) : null}
      {open && !unread ? <PaperLines id={paper.id} /> : null}
    </>
  );
}

function PaperLines({ id }: { id: string }) {
  const paper = usePaper(id);
  if (!paper.data)
    return paper.isError ? (
      <UnreadLine what="Its lines" onRetry={() => paper.refetch()} />
    ) : (
      <View style={{ gap: space.sm, paddingBottom: space.sm }} accessibilityLabel="Reading">
        <Skeleton height={16} />
        <Skeleton height={16} width="70%" />
      </View>
    );
  const lines = paperLines(paper.data);
  if (!lines.length)
    return (
      <AppText variant="footnote" tone="secondary" style={{ paddingBottom: space.sm }}>
        No lines were read off this paper.
      </AppText>
    );
  return (
    <View style={{ gap: space.sm, paddingBottom: space.sm }}>
      {lines.map((line) => (
        <View
          key={line.id}
          accessible
          style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}
        >
          <AppText variant="footnote" style={{ flex: 1 }}>
            {line.name}
          </AppText>
          <AppText
            variant="footnote"
            tone={line.unread ? "warning" : "secondary"}
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {line.quantity}
          </AppText>
        </View>
      ))}
    </View>
  );
}

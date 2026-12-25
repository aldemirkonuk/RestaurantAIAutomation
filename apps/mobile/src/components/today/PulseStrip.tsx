import React from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { AppText } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { UnreadLine } from "@/components/ui/StateViews";
import { space } from "@/design/tokens";
import { useHouseCurrency, useTodayPulse } from "@/api/queries";
import { houseMoney } from "@/lib/houseMoney";
import { deltaWords, resolvePulseStripView } from "./pulseStripView";

const place = { marginHorizontal: space.lg, marginBottom: space.lg };

/** Today's sales in one glance; opens Insights. */
export function PulseStrip() {
  const router = useRouter();
  const { data, isError, refetch } = useTodayPulse();
  const house = useHouseCurrency().data;

  if (!data) {
    return (
      <Card style={place}>
        {isError ? (
          <UnreadLine what="Today's sales" onRetry={() => refetch()} />
        ) : (
          <View style={{ gap: space.sm }} accessibilityLabel="Reading today's sales">
            <Skeleton width={90} height={12} />
            <Skeleton width={160} height={26} />
          </View>
        )}
      </Card>
    );
  }

  const revenue = resolvePulseStripView(data, new Date());
  if (revenue.status === "unavailable") {
    return (
      <Card style={place}>
        <AppText variant="caption" tone="tertiary">
          Sales today
        </AppText>
        <AppText variant="footnote" tone="secondary" style={{ marginTop: space.xs }}>
          {revenue.message}
        </AppText>
        {revenue.retry ? (
          <Button
            kind="plain"
            label="Try again"
            busyLabel="Reading…"
            onPress={() => refetch()}
            style={{ alignSelf: "flex-start" }}
          />
        ) : null}
      </Card>
    );
  }

  const detail = [
    revenue.checksLabel,
    revenue.deltaPct == null ? null : deltaWords(revenue.deltaPct),
  ].filter(Boolean);

  return (
    <PressableScale
      onPress={() => router.push("/insights")}
      accessibilityHint="Opens Insights"
      style={place}
    >
      <Card>
        <AppText variant="caption" tone="tertiary">
          Sales today
        </AppText>
        <AppText variant="display" style={{ marginTop: space.xs, fontVariant: ["tabular-nums"] }}>
          {houseMoney(revenue.amount, house)}
        </AppText>
        {detail.length ? (
          <AppText
            variant="footnote"
            tone={revenue.deltaPct != null && revenue.deltaPct < 0 ? "warning" : "secondary"}
          >
            {detail.join("  ·  ")}
          </AppText>
        ) : null}
      </Card>
    </PressableScale>
  );
}

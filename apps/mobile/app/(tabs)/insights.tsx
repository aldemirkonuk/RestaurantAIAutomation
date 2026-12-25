import React, { useMemo, useState } from "react";
import { Linking, RefreshControl, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import Animated, { LinearTransition } from "react-native-reanimated";
import { useQuery } from "@tanstack/react-query";
import { AppText } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { Meter } from "@/components/ui/Meter";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card, Hairline, Screen, ScreenHeader } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState, FreshnessLabel, UnreadLine } from "@/components/ui/StateViews";
import { usePullRefresh } from "@/components/ui/usePullRefresh";
import {
  bottles,
  cellarDigest,
  goalViews,
  wines,
  type GoalEntry,
} from "@/components/today/insightsView";
import { rise } from "@/design/enter";
import { color, space, touchTarget } from "@/design/tokens";
import { api } from "@/api/client";
import {
  useHouseCurrency,
  useInsightFeed,
  useInventory,
  useInventorySummary,
} from "@/api/queries";
import { houseMoney } from "@/lib/houseMoney";
import { useSession } from "@/state/session";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL;

/**
 * Every goal, read now. The plain goal list carries a stored figure that only
 * moves when somebody opens that goal, and no direction-aware progress: a bar
 * drawn from it showed 0% for goals half done and 100% for a limit overspent.
 */
function useGoalsNow() {
  const status = useSession((s) => s.status);
  const restaurantId = useSession((s) => s.user?.restaurantId);
  return useQuery({
    queryKey: ["analytics", "goals-progress", restaurantId],
    queryFn: () =>
      api<{ goals: GoalEntry[]; truncated?: boolean }>(
        `/analytics/goals/${restaurantId}/progress`,
        { timeoutMs: 30_000 },
      ),
    enabled: status === "signedIn" && !!restaurantId,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export default function InsightsScreen() {
  const router = useRouter();
  const house = useHouseCurrency().data;
  const inventory = useInventory();
  const summary = useInventorySummary();
  const insights = useInsightFeed();
  const goals = useGoalsNow();
  const [all, setAll] = useState(false);
  const pull = usePullRefresh(
    insights.refetch,
    goals.refetch,
    inventory.refetch,
    summary.refetch,
  );

  const cellar = useMemo(
    () => (inventory.data ? cellarDigest(inventory.data) : null),
    [inventory.data],
  );
  const { goals: goalList, held } = useMemo(
    () => goalViews(goals.data?.goals ?? []),
    [goals.data],
  );
  const parts = [insights, goals, inventory, summary];

  if (parts.every((q) => q.isError && !q.data)) {
    return (
      <Screen>
        <ScreenHeader title="Insights" />
        <ErrorState
          title="Could not read the numbers"
          message="Check your connection and try again."
          onAction={pull.onRefresh}
        />
      </Screen>
    );
  }

  const oldest = Math.min(...parts.map((q) => q.dataUpdatedAt).filter((t) => t > 0));
  const [first, ...rest] = insights.data?.insights ?? [];
  const heldBack = insights.data?.withheldForRole ?? 0;
  const shown = all ? rest : rest.slice(0, 2);

  return (
    <Screen>
      <ScrollView
        refreshControl={<RefreshControl {...pull} tintColor={color.seal} colors={[color.seal]} />}
        contentContainerStyle={{ paddingBottom: space.huge }}
      >
        <ScreenHeader title="Insights">
          <FreshnessLabel
            updatedAt={Number.isFinite(oldest) ? oldest : null}
            failed={parts.some((q) => q.isError && !!q.data)}
            align="left"
          />
        </ScreenHeader>

        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          <Animated.View entering={rise(0)} layout={LinearTransition.duration(200)}>
            <Card style={{ gap: space.md }}>
              <CardTitle>What stands out</CardTitle>
              {!insights.data ? (
                insights.isError ? (
                  <UnreadLine what="The insights" onRetry={() => insights.refetch()} />
                ) : (
                  <Reading />
                )
              ) : !first ? (
                heldBack > 0 ? null : (
                  <Quiet>Nothing stands out right now.</Quiet>
                )
              ) : (
                <>
                  <AppText variant="lead">{first.sentence}</AppText>
                  {shown.map((ins) => (
                    <View key={ins.sentence} style={{ gap: space.md }}>
                      <Hairline />
                      <AppText variant="body" tone="secondary">
                        {ins.sentence}
                      </AppText>
                    </View>
                  ))}
                  {rest.length > 2 ? (
                    <Button
                      kind="plain"
                      label={all ? "Show fewer" : `Show ${rest.length - 2} more`}
                      onPress={() => setAll((v) => !v)}
                      style={{ alignSelf: "flex-start" }}
                    />
                  ) : null}
                </>
              )}
              {heldBack > 0 ? (
                <Quiet>
                  {heldBack === 1
                    ? "One insight is for owners and managers."
                    : `${heldBack} insights are for owners and managers.`}
                </Quiet>
              ) : null}
              {WEB_URL ? (
                <Button
                  kind="primary"
                  label="Open full reports"
                  accessibilityHint="Opens the web in your browser"
                  onPress={() => void Linking.openURL(`${WEB_URL}/reports`).catch(() => {})}
                />
              ) : null}
            </Card>
          </Animated.View>

          <Animated.View entering={rise(1)}>
            <Card style={{ gap: space.md }}>
              <CardTitle>Goals</CardTitle>
              {!goals.data ? (
                goals.isError ? (
                  <UnreadLine what="The goals" onRetry={() => goals.refetch()} />
                ) : (
                  <Reading />
                )
              ) : goalList.length === 0 && held === 0 ? (
                <Quiet>No goals yet. Set one on the web.</Quiet>
              ) : (
                <>
                  {goalList.map((g, i) => (
                    <View key={g.id} style={{ gap: space.sm }} accessible>
                      {i > 0 ? <Hairline /> : null}
                      <Pair title={g.name} value={g.figure ?? ""} strong />
                      {g.bar !== null ? (
                        <Meter
                          value={g.bar}
                          tint={g.tone === "behind" ? color.warning : color.seal}
                        />
                      ) : null}
                      {g.words ? (
                        <AppText
                          variant="footnote"
                          tone={g.tone === "behind" ? "warning" : "secondary"}
                        >
                          {g.words}
                        </AppText>
                      ) : null}
                      {g.advice ? (
                        <AppText variant="footnote">Worth a look: {g.advice}</AppText>
                      ) : null}
                    </View>
                  ))}
                  {held > 0 ? (
                    <Quiet>
                      {held === 1
                        ? "One goal is for owners and managers."
                        : `${held} goals are for owners and managers.`}
                    </Quiet>
                  ) : null}
                  {goals.data.truncated ? <Quiet>The rest are on the web.</Quiet> : null}
                </>
              )}
            </Card>
          </Animated.View>

          <Animated.View entering={rise(2)}>
            <Card>
              <CardTitle>In the cellar</CardTitle>
              {!cellar || !summary.data ? (
                (inventory.isError && !cellar) || (summary.isError && !summary.data) ? (
                  <UnreadLine
                    what="The cellar"
                    onRetry={() => {
                      void inventory.refetch();
                      void summary.refetch();
                    }}
                  />
                ) : (
                  <Reading />
                )
              ) : (
                <PressableScale
                  row
                  onPress={() => router.push("/cellar")}
                  accessibilityHint="Opens the Cellar"
                >
                  <Pair title="On hand" value={bottles(summary.data.totalBottles)} padded />
                  <Hairline />
                  <Pair title="Running low" value={wines(summary.data.lowStockCount)} padded />
                  <Hairline />
                  <Pair title="Time to reorder" value={wines(cellar.reorder)} padded />
                  <Hairline />
                  <Pair
                    title="Not selling"
                    value={
                      cellar.still > 0 && cellar.stillValue !== null
                        ? `${wines(cellar.still)}, ${houseMoney(cellar.stillValue, house)}`
                        : wines(cellar.still)
                    }
                    padded
                  />
                  {cellar.classes ? (
                    <>
                      <Hairline />
                      <Pair title="Wines by class" value={cellar.classes} padded />
                    </>
                  ) : null}
                </PressableScale>
              )}
            </Card>
          </Animated.View>

          {cellar && cellar.movers.length > 0 ? (
            <Animated.View entering={rise(3)}>
              <Card>
                <CardTitle>Selling fastest</CardTitle>
                {cellar.movers.map((i) => (
                  <PressableScale
                    row
                    key={i.id}
                    onPress={() => router.push({ pathname: "/cellar/[id]", params: { id: i.id } })}
                    style={{ minHeight: touchTarget, justifyContent: "center", gap: space.xs }}
                  >
                    <Pair
                      title={String(i.wineName ?? i.wine_name ?? "Name not recorded")}
                      value={`${Number(i.velocityPerDay).toFixed(1)} a day`}
                    />
                    <Meter
                      value={(i.velocityPerDay ?? 0) / (cellar.movers[0].velocityPerDay ?? 1)}
                    />
                  </PressableScale>
                ))}
              </Card>
            </Animated.View>
          ) : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

function CardTitle({ children }: { children: string }) {
  return (
    <AppText
      variant="caption"
      tone="tertiary"
      accessibilityRole="header"
      style={{ marginBottom: space.xs }}
    >
      {children}
    </AppText>
  );
}

function Quiet({ children }: { children: string }) {
  return (
    <AppText variant="footnote" tone="secondary">
      {children}
    </AppText>
  );
}

function Reading() {
  return (
    <View style={{ gap: space.sm }} accessibilityLabel="Reading">
      <Skeleton width="100%" height={15} />
      <Skeleton width="80%" height={15} />
    </View>
  );
}

function Pair({
  title,
  value,
  strong = false,
  padded = false,
}: {
  title: string;
  value: string;
  strong?: boolean;
  padded?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        gap: space.md,
        paddingVertical: padded ? space.md : 0,
      }}
    >
      <AppText variant={strong ? "bodyMedium" : "body"} numberOfLines={2} style={{ flex: 1 }}>
        {title}
      </AppText>
      <AppText
        variant="bodyMedium"
        tone="secondary"
        style={{ flexShrink: 1, textAlign: "right", fontVariant: ["tabular-nums"] }}
      >
        {value}
      </AppText>
    </View>
  );
}

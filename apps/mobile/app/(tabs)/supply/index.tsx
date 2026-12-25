import React, { useMemo } from "react";
import { RefreshControl, SectionList, View } from "react-native";
import Animated from "react-native-reanimated";
import { useRouter } from "expo-router";
import { AppText } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { RowSkeletons } from "@/components/ui/RowSkeletons";
import { Card, Screen, ScreenHeader } from "@/components/ui/Screen";
import { EmptyState, ErrorState, FreshnessLabel } from "@/components/ui/StateViews";
import { OrderRow } from "@/components/supply/OrderRow";
import { isOpenOrder } from "@/lib/orderWords";
import { usePullRefresh } from "@/components/ui/usePullRefresh";
import { rise } from "@/design/enter";
import { color, space, type } from "@/design/tokens";
import { useOrderHistory, usePendingOrders } from "@/api/queries";
import type { ProcurementOrder } from "@/api/types";
import { TipStrip } from "@/guidance/TipStrip";

/** Finished orders shown; the rest are looked up on the web. */
const DONE_SHOWN = 30;
/** A section's title and the space under it. */
const SECTION_HEAD = type.caption.lineHeight + space.sm;

export default function SupplyScreen() {
  const router = useRouter();
  const pending = usePendingOrders();
  const history = useOrderHistory();

  const { sections, older } = useMemo(() => {
    const all = new Map<string, ProcurementOrder>();
    for (const o of pending.data ?? []) all.set(o.id, o);
    for (const o of history.data?.orders ?? []) if (!all.has(o.id)) all.set(o.id, o);
    const orders = [...all.values()];
    const open = orders.filter((o) => isOpenOrder(o.status));
    const closed = orders.filter((o) => !isOpenOrder(o.status));
    const result = [];
    if (open.length) result.push({ title: "Open", data: open });
    if (closed.length) result.push({ title: "Done", data: closed.slice(0, DONE_SHOWN) });
    return {
      sections: result,
      older: closed.length > DONE_SHOWN || !!history.data?.more,
    };
  }, [pending.data, history.data]);

  const isLoading = (pending.isLoading || history.isLoading) && sections.length === 0;
  const isError = pending.isError && history.isError && sections.length === 0;
  // The two reads cover different orders, so one failing leaves a gap that must
  // not look like a short list.
  const gap =
    history.isError && !pending.isError
      ? "Only orders awaiting approval are current. The rest could not be read."
      : pending.isError && !history.isError
        ? "Orders awaiting approval could not be read. Some may be missing."
        : pending.isError && history.isError
          ? "Orders could not be read just now. This is the last list this phone saw."
          : null;
  const reload = () => Promise.all([pending.refetch(), history.refetch()]);
  const pull = usePullRefresh(pending.refetch, history.refetch);

  return (
    <Screen>
      <TipStrip pageId="orders" />
      <ScreenHeader title="Supply">
        <FreshnessLabel
          updatedAt={pending.dataUpdatedAt || history.dataUpdatedAt || null}
          align="left"
        />
      </ScreenHeader>

      {isLoading ? (
        <View style={{ paddingTop: SECTION_HEAD }}>
          <RowSkeletons count={6} label="Reading the orders" />
        </View>
      ) : isError ? (
        <ErrorState
          title="Couldn't load orders"
          onAction={reload}
        />
      ) : (
        <SectionList
          sections={sections}
          refreshControl={
            <RefreshControl
              {...pull}
              tintColor={color.wine}
            />
          }
          ListHeaderComponent={
            gap ? (
              <Card
                style={{
                  marginHorizontal: space.lg,
                  marginBottom: space.lg,
                  paddingBottom: space.xs,
                  backgroundColor: color.warningTint,
                }}
              >
                <AppText variant="footnote" accessibilityLiveRegion="polite">
                  {gap}
                </AppText>
                <Button
                  kind="plain"
                  label="Try again"
                  busyLabel="Reading…"
                  onPress={reload}
                  style={{ alignSelf: "flex-start" }}
                />
              </Card>
            ) : null
          }
          keyExtractor={(item) => item.id}
          renderItem={({ item, index, section }) => (
            <Animated.View
              // Only the first screenful arrives; rows scrolled back to do not.
              entering={section === sections[0] && index < 5 ? rise(index) : undefined}
            >
              <OrderRow
                order={item}
                onPress={() => router.push({ pathname: "/supply/[id]", params: { id: item.id } })}
              />
            </Animated.View>
          )}
          renderSectionHeader={({ section }) => (
            <View
              style={{
                paddingHorizontal: space.lg,
                paddingTop: section === sections[0] ? 0 : space.xl,
                paddingBottom: space.sm,
              }}
            >
              <AppText variant="caption" tone="tertiary">
                {section.title}
              </AppText>
            </View>
          )}
          ListEmptyComponent={
            gap ? null : (
              <EmptyState
                title="No orders yet"
                message="Reorder proposals appear in Today; approved orders live here."
              />
            )
          }
          ListFooterComponent={
            older ? (
              <AppText
                variant="caption"
                tone="tertiary"
                align="center"
                style={{ padding: space.lg }}
              >
                Older finished orders are on the web.
              </AppText>
            ) : null
          }
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: space.huge }}
        />
      )}
    </Screen>
  );
}

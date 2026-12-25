import React, { useMemo } from "react";
import { RefreshControl, SectionList, View } from "react-native";
import { useRouter } from "expo-router";
import { AppText } from "@/components/ui/AppText";
import { Screen, ScreenHeader } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorState, FreshnessLabel } from "@/components/ui/StateViews";
import { OrderRow } from "@/components/supply/OrderRow";
import { PressableScale } from "@/components/ui/PressableScale";
import { isOpenOrder } from "@/lib/orderWords";
import { usePullRefresh } from "@/components/ui/usePullRefresh";
import { color, radius, space } from "@/design/tokens";
import { useOrderHistory, usePendingOrders } from "@/api/queries";
import type { ProcurementOrder } from "@/api/types";
import { TipStrip } from "@/guidance/TipStrip";

/** Finished orders shown; the rest are looked up on the web. */
const DONE_SHOWN = 30;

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
        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={{ gap: 6 }}>
              <Skeleton width={200} height={17} />
              <Skeleton width={130} height={12} />
            </View>
          ))}
        </View>
      ) : isError ? (
        <ErrorState
          title="Couldn't load orders"
          onAction={() => void reload()}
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
              <PressableScale
                onPress={() => void reload()}
                accessibilityRole="button"
                style={{
                  marginHorizontal: space.lg,
                  marginBottom: space.lg,
                  padding: space.md,
                  borderRadius: radius.control,
                  backgroundColor: color.warningTint,
                }}
              >
                <AppText variant="footnote">{gap}</AppText>
                <AppText variant="footnote" tone="wine">
                  Try again
                </AppText>
              </PressableScale>
            ) : null
          }
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <OrderRow
              order={item}
              onPress={() => router.push({ pathname: "/supply/[id]", params: { id: item.id } })}
            />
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

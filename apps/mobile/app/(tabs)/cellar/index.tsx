import React, { useMemo, useState } from "react";
import { TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { Screen } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorState, FreshnessLabel } from "@/components/ui/StateViews";
import { WineRow } from "@/components/cellar/WineRow";
import { color, font, radius, space } from "@/design/tokens";
import { useInventory } from "@/api/queries";
import type { InventoryItem } from "@/api/types";
import {
  findStock,
  signalsUnread,
  unreadStock,
  type StockFilter,
} from "@/lib/stockItem";
import { usePullRefresh } from "@/lib/usePullRefresh";
import { TipStrip } from "@/guidance/TipStrip";

const FILTERS: Array<{ key: StockFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "low", label: "Low" },
  { key: "reorder", label: "Reorder" },
  { key: "dead", label: "Still" },
];

export default function CellarScreen() {
  const router = useRouter();
  const { data, isLoading, isError, isRefetching, refetch, dataUpdatedAt } = useInventory();
  const pull = usePullRefresh(isRefetching, refetch);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StockFilter>("all");

  const items = useMemo(
    () => findStock(data ?? [], filter, query),
    [data, query, filter],
  );
  // These two marks come from a separate read; without it the filter is blind.
  const blind =
    (filter === "reorder" || filter === "dead") && signalsUnread(data ?? []);
  const unread = filter === "low" ? unreadStock(data ?? [], query) : 0;

  return (
    <Screen>
      <TipStrip pageId="inventory" />
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.md }}>
        <AppText variant="title">Cellar</AppText>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: color.surface,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: color.hairline,
            paddingHorizontal: space.md,
            gap: space.sm,
          }}
        >
          <Ionicons name="search" size={17} color={color.inkQuaternary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search wine, producer, grape"
            placeholderTextColor={color.inkQuaternary}
            style={{
              flex: 1,
              paddingVertical: 11,
              fontSize: 15,
              fontFamily: font.sans,
              color: color.ink,
            }}
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
        </View>

        <View style={{ flexDirection: "row", gap: space.sm, paddingBottom: space.sm }}>
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <PressableScale
                key={f.key}
                onPress={() => setFilter(f.key)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={{
                  paddingHorizontal: space.lg,
                  paddingVertical: 10,
                  borderRadius: 999,
                  backgroundColor: active ? color.wine : color.surface,
                  borderWidth: 1,
                  borderColor: active ? color.wine : color.hairline,
                }}
              >
                <AppText variant="caption" tone={active ? "onWine" : "secondary"}>
                  {f.label}
                </AppText>
              </PressableScale>
            );
          })}
        </View>
      </View>

      {isLoading && !data ? (
        <View style={{ paddingHorizontal: space.lg, gap: space.md, paddingTop: space.md }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <View key={i} style={{ gap: 6 }}>
              <Skeleton width={210} height={17} />
              <Skeleton width={130} height={12} />
            </View>
          ))}
        </View>
      ) : isError && !data ? (
        <ErrorState
          title="Couldn't load the cellar"
          message="Check your connection and try again."
          onAction={() => refetch()}
        />
      ) : (
        <FlashList
          data={items}
          keyExtractor={(item: InventoryItem) => item.id}
          renderItem={({ item }) => (
            <WineRow
              item={item}
              onPress={() =>
                router.push({ pathname: "/cellar/[id]", params: { id: item.id } })
              }
            />
          )}
          {...pull}
          ListHeaderComponent={
            <>
              {isError ? (
                <AppText variant="caption" tone="warning" align="center">
                  Could not be read just now. Showing the last copy.
                </AppText>
              ) : null}
              {unread > 0 ? (
                <AppText variant="caption" tone="warning" align="center">
                  {unread} {unread === 1 ? "wine" : "wines"} left out: stock not
                  read.
                </AppText>
              ) : null}
              <FreshnessLabel updatedAt={dataUpdatedAt || null} />
            </>
          }
          ListEmptyComponent={
            <EmptyState
              title={
                blind
                  ? "Could not be read"
                  : query
                    ? "No matches"
                    : filter !== "all"
                      ? "Nothing here"
                      : "The cellar is empty"
              }
              message={
                blind
                  ? "Sales history did not load, so this list cannot be worked out. Pull down to try again."
                  : query
                    ? "Try another name, producer or grape."
                    : filter !== "all"
                      ? "No wine matches this filter right now."
                      : "Add wines from the web dashboard to see them here."
              }
            />
          }
          contentContainerStyle={{ paddingBottom: space.huge }}
        />
      )}
    </Screen>
  );
}

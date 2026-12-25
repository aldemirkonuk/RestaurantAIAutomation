import React from "react";
import { View } from "react-native";
import { Skeleton } from "./Skeleton";
import { color, space } from "@/design/tokens";

/** Rows being read, on the ground and at the height of the rows that replace them. */
export function RowSkeletons({ count, label }: { count: number; label: string }) {
  return (
    <View accessible accessibilityLabel={label}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          style={{
            minHeight: 63,
            justifyContent: "center",
            gap: space.sm,
            paddingHorizontal: space.lg,
            paddingVertical: space.md,
            backgroundColor: color.surface,
            borderBottomWidth: 1,
            borderBottomColor: color.hairline,
          }}
        >
          <Skeleton width={200 - (i % 3) * 24} height={16} />
          <Skeleton width={120 + (i % 2) * 24} height={12} />
        </View>
      ))}
    </View>
  );
}

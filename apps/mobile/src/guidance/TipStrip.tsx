import React from "react";
import { View } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, radius, space } from "@/design/tokens";
import { TIP_REGISTRY } from "./content";
import { useGuidanceOptional } from "./GuidanceProvider";
import type { PageTourId } from "./types";

export function TipStrip({ pageId }: { pageId: PageTourId }) {
  const guidance = useGuidanceOptional();
  if (!guidance || guidance.tipVisibleFor !== pageId) return null;
  const tip = TIP_REGISTRY[pageId];

  return (
    <View
      style={{
        marginHorizontal: space.lg,
        marginBottom: space.md,
        padding: space.md,
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: color.wineTintStrong,
        backgroundColor: color.wineTint,
        gap: space.sm,
      }}
    >
      <AppText variant="footnote">{tip.body}</AppText>
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <PressableScale
          onPress={() => guidance.startTour(pageId)}
          accessibilityRole="button"
          style={{
            backgroundColor: color.wineStrong,
            paddingHorizontal: space.lg,
            borderRadius: radius.control,
            minHeight: 44,
            justifyContent: "center",
          }}
        >
          <AppText variant="footnote" tone="onWine">
            Show me
          </AppText>
        </PressableScale>
        <PressableScale
          onPress={() => guidance.dismissTip(pageId)}
          accessibilityRole="button"
          accessibilityHint="Closes this tip for good. Help can bring it back."
          style={{
            paddingHorizontal: space.lg,
            borderRadius: radius.control,
            minHeight: 44,
            justifyContent: "center",
          }}
        >
          <AppText variant="footnote" tone="secondary">
            Got it
          </AppText>
        </PressableScale>
      </View>
    </View>
  );
}

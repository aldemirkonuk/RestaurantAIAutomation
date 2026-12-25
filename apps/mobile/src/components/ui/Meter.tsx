import React, { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { timing } from "@/design/motion";
import { color } from "@/design/tokens";

/** A share from 0 to 1, drawn. The figure itself is always written beside it. */
export function Meter({ value, tint = color.seal }: { value: number; tint?: string }) {
  const share = useSharedValue(0);
  useEffect(() => {
    share.value = withTiming(Math.min(1, Math.max(0, value)), timing.slow);
  }, [share, value]);
  const fill = useAnimatedStyle(() => ({ width: `${share.value * 100}%` }));

  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ height: 6, borderRadius: 3, backgroundColor: color.fill, overflow: "hidden" }}
    >
      <Animated.View style={[{ height: 6, borderRadius: 3, backgroundColor: tint }, fill]} />
    </View>
  );
}

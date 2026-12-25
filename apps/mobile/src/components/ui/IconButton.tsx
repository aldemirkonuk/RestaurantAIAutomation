import React from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "./AppText";
import { PressableScale } from "./PressableScale";
import { color, touchTarget } from "@/design/tokens";

interface IconButtonProps {
  icon: keyof typeof Ionicons.glyphMap;
  /** What it does, in words: the icon alone says nothing to a screen reader. */
  label: string;
  onPress: () => void;
  tint?: string;
  size?: number;
  badge?: number;
}

export function IconButton({
  icon,
  label,
  onPress,
  tint = color.inkSecondary,
  size = 21,
  badge = 0,
}: IconButtonProps) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={label}
      style={{
        width: touchTarget,
        height: touchTarget,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Ionicons name={icon} size={size} color={tint} />
      <CountBadge count={badge} style={{ top: 4, right: 2 }} />
    </PressableScale>
  );
}

/** A count over an icon. The words belong in the icon's own label. */
export function CountBadge({
  count,
  style,
}: {
  count: number;
  style: { top: number; right: number };
}) {
  if (count <= 0) return null;
  return (
    <View
      style={{
        position: "absolute",
        minWidth: 17,
        minHeight: 17,
        borderRadius: 999,
        paddingHorizontal: 4,
        backgroundColor: color.seal,
        alignItems: "center",
        justifyContent: "center",
        ...style,
      }}
    >
      <AppText
        variant="caption"
        tone="onWine"
        maxFontSizeMultiplier={1.2}
        style={{ fontSize: 10.5, lineHeight: 13 }}
      >
        {count > 99 ? "99+" : count}
      </AppText>
    </View>
  );
}

import React from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "./AppText";
import { PressableScale } from "./PressableScale";
import { color, space, touchTarget } from "@/design/tokens";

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
      <CountBadge text={badge > 0 ? (badge > 99 ? "99+" : String(badge)) : null} style={{ top: 4, right: 2 }} />
    </PressableScale>
  );
}

/** A count over an icon. The words belong in the icon's own label. */
export function CountBadge({
  text,
  style,
}: {
  text: string | null;
  style: { top: number; right: number };
}) {
  if (!text) return null;
  return (
    <View
      style={{
        position: "absolute",
        minWidth: 17,
        minHeight: 17,
        borderRadius: 999,
        paddingHorizontal: space.xs,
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
        style={{ fontSize: 11, lineHeight: 13 }}
      >
        {text}
      </AppText>
    </View>
  );
}

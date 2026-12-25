import React from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { AppText } from "./AppText";
import { PressableScale } from "./PressableScale";
import { color, radius, space, touchTarget } from "@/design/tokens";

type Kind = "primary" | "tinted" | "quiet" | "plain" | "danger";

const GROUND: Record<Kind, string> = {
  primary: color.seal,
  tinted: color.wineTintStrong,
  quiet: color.fill,
  plain: "transparent",
  danger: color.dangerTint,
};

const TONE = {
  primary: "onWine",
  tinted: "wine",
  quiet: "primary",
  plain: "wine",
  danger: "danger",
} as const;

interface ButtonProps {
  label: string;
  onPress: () => void;
  /** One `primary` per screen. */
  kind?: Kind;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  onPress,
  kind = "quiet",
  disabled = false,
  style,
  ...a11y
}: ButtonProps) {
  return (
    <PressableScale
      {...a11y}
      onPress={onPress}
      disabled={disabled}
      accessibilityState={{ disabled }}
      style={[
        {
          minHeight: touchTarget,
          minWidth: touchTarget,
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: kind === "plain" ? 0 : space.xl,
          paddingVertical: space.sm,
          borderRadius: radius.control,
          backgroundColor: GROUND[kind],
          opacity: disabled ? 0.55 : 1,
        },
        style,
      ]}
    >
      <AppText variant="bodyMedium" tone={TONE[kind]}>
        {label}
      </AppText>
    </PressableScale>
  );
}

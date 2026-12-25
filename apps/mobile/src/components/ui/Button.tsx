import React from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { AppText } from "./AppText";
import { PressableScale } from "./PressableScale";
import { useWorking } from "./useWorking";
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
  /** Returns the work it starts: the button then says so and waits for it. */
  onPress: () => unknown;
  /** Its words while that work is on its way. */
  busyLabel?: string;
  /** The same wait, when somebody else holds it. */
  busy?: boolean;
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
  busy = false,
  busyLabel,
  style,
  ...a11y
}: ButtonProps) {
  const [working, press] = useWorking(onPress);
  const waiting = busy || working;
  const inert = disabled || waiting;
  return (
    <PressableScale
      {...a11y}
      onPress={press}
      disabled={inert}
      accessibilityState={{ disabled: inert, busy: waiting }}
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
          opacity: inert ? 0.55 : 1,
        },
        style,
      ]}
    >
      <AppText variant="bodyMedium" tone={TONE[kind]}>
        {waiting && busyLabel ? busyLabel : label}
      </AppText>
    </PressableScale>
  );
}

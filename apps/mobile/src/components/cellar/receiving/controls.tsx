import React, { useEffect, useState } from "react";
import { TextInput, View, type TextInputProps } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, font, radius, space } from "@/design/tokens";

/** A thumb-sized button: 56 points tall, for cold hands and gloves. */
export function ThumbButton({
  label,
  hint,
  onPress,
  primary,
  disabled,
  flex,
}: {
  label: string;
  /** What a screen reader says when the label is only a sign. */
  hint?: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  flex?: number;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={hint ?? label}
      accessibilityState={{ disabled: !!disabled }}
      style={{
        flex,
        minHeight: 56,
        paddingHorizontal: space.lg,
        borderRadius: radius.control,
        backgroundColor: disabled
          ? color.fillStrong
          : primary
            ? color.wine
            : color.fill,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <AppText
        variant="bodyMedium"
        tone={disabled ? "tertiary" : primary ? "onWine" : "primary"}
        align="center"
      >
        {label}
      </AppText>
    </PressableScale>
  );
}

/** A big count: tap the number to type it, or use the buttons under it. */
export function BigCount({
  value,
  onChange,
  label,
}: {
  value: number | null;
  onChange: (next: number | null) => void;
  label: string;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => {
    setText(value == null ? "" : String(value));
  }, [value]);
  return (
    <TextInput
      value={text}
      onChangeText={(raw) => {
        const digits = raw.replace(/\D/g, "").slice(0, 5);
        setText(digits);
        onChange(digits === "" ? null : Number(digits));
      }}
      keyboardType="number-pad"
      placeholder="–"
      placeholderTextColor={color.inkQuaternary}
      accessibilityLabel={label}
      selectTextOnFocus
      style={{
        fontSize: 72,
        lineHeight: 84,
        minWidth: 160,
        textAlign: "center",
        fontFamily: font.sansBold,
        fontVariant: ["tabular-nums"],
        color: color.ink,
        padding: 0,
      }}
    />
  );
}

export function Field({
  label,
  ...input
}: { label: string } & TextInputProps) {
  return (
    <View style={{ gap: space.xs }}>
      <AppText variant="caption" tone="tertiary">
        {label}
      </AppText>
      <TextInput
        {...input}
        accessibilityLabel={label}
        placeholderTextColor={color.inkQuaternary}
        style={{
          minHeight: 48,
          paddingHorizontal: space.md,
          paddingVertical: space.md,
          borderRadius: radius.control,
          backgroundColor: color.fill,
          fontSize: 16,
          fontFamily: font.sans,
          color: color.ink,
        }}
      />
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{
        minHeight: 48,
        paddingHorizontal: space.lg,
        borderRadius: radius.pill,
        backgroundColor: selected ? color.wine : color.fill,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <AppText variant="bodyMedium" tone={selected ? "onWine" : "primary"}>
        {label}
      </AppText>
    </PressableScale>
  );
}

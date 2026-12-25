import React from "react";
import { View, ViewStyle, StyleProp } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "./AppText";
import { color, space } from "@/design/tokens";

interface ScreenProps {
  children: React.ReactNode;
  /** Skip top inset when a header handles it. */
  edgeTop?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Screen({ children, edgeTop = true, style }: ScreenProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        {
          flex: 1,
          backgroundColor: color.surfaceSecondary,
          paddingTop: edgeTop ? insets.top : 0,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Hairline({ inset = 0 }: { inset?: number }) {
  return (
    <View
      style={{
        height: 1,
        backgroundColor: color.hairline,
        marginLeft: inset || undefined,
      }}
    />
  );
}

export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          backgroundColor: color.surface,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: color.hairline,
          padding: space.lg,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** The one heading of a screen, with an optional quiet line under it. */
export function ScreenHeader({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <View
      style={{
        paddingHorizontal: space.lg,
        paddingTop: space.md,
        // A quiet line keeps its place when it is empty, so it is the space.
        paddingBottom: children ? space.sm : space.lg,
        gap: space.xs,
      }}
    >
      <AppText variant="heading">{title}</AppText>
      {children}
    </View>
  );
}

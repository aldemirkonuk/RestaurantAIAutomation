import React from "react";
import {
  Pressable,
  PressableProps,
  StyleProp,
  StyleSheet,
  ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { pressDim, pressScale, spring, timing } from "@/design/motion";
import { haptic } from "@/design/haptics";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

interface PressableScaleProps extends PressableProps {
  style?: StyleProp<ViewStyle>;
  /** Play the selection tick on press. Default true. */
  hapticTick?: boolean;
  /** An edge-to-edge list row: it dims, since shrinking would open gaps. */
  row?: boolean;
  children?: React.ReactNode;
}

/**
 * The app's one press affordance: a barely-there scale-down on touch and a
 * spring settle on release. Every tappable surface uses this so the whole
 * app shares a single physical feel. With reduced motion nothing moves; the
 * surface dims under the finger, as a list row always does.
 */
export function PressableScale({
  style,
  hapticTick = true,
  row = false,
  onPressIn,
  onPressOut,
  onPress,
  ...rest
}: PressableScaleProps) {
  const pressed = useSharedValue(0);
  const dims = useReducedMotion() || row;
  const opacity = Number(StyleSheet.flatten(style)?.opacity ?? 1);

  const animatedStyle = useAnimatedStyle(() =>
    dims
      ? { opacity: opacity * (1 - (1 - pressDim) * pressed.value) }
      : { transform: [{ scale: 1 - (1 - pressScale) * pressed.value }] },
  );

  return (
    <AnimatedPressable
      accessibilityRole="button"
      {...rest}
      style={[style, animatedStyle]}
      onPressIn={(e) => {
        pressed.value = withTiming(1, timing.fast);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        pressed.value = dims
          ? withTiming(0, timing.base)
          : withSpring(0, spring.settle);
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (hapticTick) haptic.tick();
        onPress?.(e);
      }}
    />
  );
}

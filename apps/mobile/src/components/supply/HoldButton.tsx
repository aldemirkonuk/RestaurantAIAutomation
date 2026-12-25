import React, { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, AppState, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, radius, space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { HOLD_MS, type HeldApproval, type HoldPhase } from "@/lib/heldApproval";

interface HoldButtonProps {
  control: HeldApproval;
  phase: HoldPhase;
  error?: string;
  disabled?: boolean;
  /** "Hold to approve order" */
  idle: string;
  /** "Approving…" */
  sending: string;
  /** "Approved" */
  done: string;
  /** What a screen-reader user confirms instead of holding. */
  confirm: { title: string; message: string; action: string };
}

/**
 * The one hold in the app: the bar fills while the finger is down and empties
 * when it lifts early. Leaving the app lets go. With a screen reader the same
 * action is two taps, and with reduced motion the words change but nothing
 * moves.
 */
export function HoldButton({
  control,
  phase,
  error,
  disabled,
  idle,
  sending,
  done,
  confirm,
}: HoldButtonProps) {
  const [screenReader, setScreenReader] = useState(false);
  const still = useReducedMotion();
  const fill = useSharedValue(0);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => {
      if (active) setScreenReader(value);
    });
    const listener = AccessibilityInfo.addEventListener(
      "screenReaderChanged",
      setScreenReader,
    );
    return () => {
      active = false;
      listener.remove();
    };
  }, []);

  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") control.cancel();
    });
    return () => {
      control.cancel();
      listener.remove();
    };
  }, [control]);

  useEffect(() => {
    if (phase === "holding") {
      fill.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear });
    } else if (phase === "idle") {
      fill.value = withTiming(0, { duration: 140 });
    }
  }, [phase, fill]);

  // Each act says its own success: by then this button may be gone.
  useEffect(() => {
    if (error) haptic.warn();
  }, [error]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: fill.value }],
  }));

  const askTwice = () => {
    control.begin(false);
    let confirmed = false;
    Alert.alert(
      confirm.title,
      confirm.message,
      [
        { text: "Cancel", style: "cancel", onPress: control.cancel },
        {
          text: confirm.action,
          onPress: () => {
            confirmed = true;
            void control.confirm();
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          if (!confirmed) control.cancel();
        },
      },
    );
  };

  const busy = phase === "sending" || phase === "approved";
  return (
    <View style={{ gap: space.sm }}>
      <PressableScale
        onPressIn={() => {
          if (!screenReader) control.begin();
        }}
        onPressOut={() => {
          if (!screenReader) control.cancel();
        }}
        onPress={screenReader ? askTwice : undefined}
        accessibilityRole="button"
        accessibilityLabel={idle}
        accessibilityState={{ disabled: disabled || busy, busy: phase === "sending" }}
        disabled={disabled || busy}
        style={{
          backgroundColor: disabled ? color.fillStrong : color.wine,
          borderRadius: radius.control,
          minHeight: 56,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        {still ? null : (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: "absolute",
                top: 0,
                bottom: 0,
                left: 0,
                right: 0,
                backgroundColor: color.wineStrong,
                transformOrigin: "left",
              },
              fillStyle,
            ]}
          />
        )}
        <AppText variant="bodyMedium" tone={disabled ? "tertiary" : "onWine"}>
          {phase === "holding"
            ? "Keep holding…"
            : phase === "sending"
              ? sending
              : phase === "approved"
                ? done
                : idle}
        </AppText>
      </PressableScale>
      {error ? (
        <AppText
          variant="footnote"
          tone="danger"
          accessibilityLiveRegion="polite"
        >
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

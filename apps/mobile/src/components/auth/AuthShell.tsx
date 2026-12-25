/**
 * The chrome every screen you can reach without a session shares.
 *
 * Web has `components/brand/AuthShell.tsx` doing the same job for the same
 * eight routes; this is its counterpart, not a port — the phone needs keyboard
 * avoidance and a scroll container that web does not, and it must not need the
 * tab bar, which does not exist out here.
 */

import React, { createContext, useContext, useEffect, useRef } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  TextInput,
  TextInputProps,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { Screen } from "@/components/ui/Screen";
import { rise } from "@/design/enter";
import { color, font, radius, space } from "@/design/tokens";

/** Tells the shell which field has focus, so it can keep it in view. */
const RevealContext = createContext<(field: View) => void>(() => {});

export function AuthShell({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: React.ReactNode;
}) {
  const scroll = useRef<ScrollView>(null);
  const content = useRef<View>(null);
  const focused = useRef<View | null>(null);

  const reveal = useRef(() => {
    if (!focused.current || !content.current) return;
    focused.current.measureLayout(
      content.current,
      // A label's height of room above, so the field is never flush to the edge.
      (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - space.huge) }),
      () => {},
    );
  }).current;

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", reveal);
    return () => shown.remove();
  }, [reveal]);

  const onField = useRef((field: View) => {
    focused.current = field;
    if (Keyboard.isVisible()) reveal();
  }).current;

  return (
    <Screen style={{ backgroundColor: color.surface }}>
      {/* Both platforms: Android draws edge to edge, so the window no longer
          shrinks for the keyboard. Where it does, the overlap measures zero. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView
          ref={scroll}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          <View
            ref={content}
            collapsable={false}
            style={{
              flexGrow: 1,
              justifyContent: "center",
              paddingHorizontal: space.xl,
              paddingVertical: space.xxl,
            }}
          >
            <Animated.View
              entering={rise()}
              style={{ gap: space.sm, marginBottom: space.xl }}
            >
              <AppText variant="signature" tone="wine">
                Mudavym
              </AppText>
              <AppText variant="display" accessibilityRole="header">
                {title}
              </AppText>
              {intro ? (
                <AppText variant="body" tone="secondary">
                  {intro}
                </AppText>
              ) : null}
            </Animated.View>

            <RevealContext.Provider value={onField}>
              <View style={{ gap: space.md }}>{children}</View>
            </RevealContext.Provider>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const inputStyle = {
  backgroundColor: color.surface,
  borderWidth: 1,
  borderRadius: radius.control,
  paddingHorizontal: space.lg,
  minHeight: 48,
  paddingVertical: space.md,
  fontSize: 15,
  fontFamily: font.sans,
  color: color.ink,
} as const;

export function AuthField({
  label,
  error,
  hint,
  inputRef,
  next,
  onFocus,
  ...rest
}: TextInputProps & {
  label: string;
  error?: string | null;
  hint?: string;
  inputRef?: React.Ref<TextInput>;
  /** The field the keyboard's "next" key moves to. */
  next?: React.RefObject<TextInput | null>;
}) {
  const box = useRef<View>(null);
  const reveal = useContext(RevealContext);
  return (
    <View ref={box} collapsable={false} style={{ gap: space.xs }}>
      <AppText variant="caption" tone="secondary">
        {label}
      </AppText>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        {...(next
          ? {
              returnKeyType: "next" as const,
              submitBehavior: "submit" as const,
              onSubmitEditing: () => next.current?.focus(),
            }
          : {})}
        {...rest}
        ref={inputRef}
        onFocus={(e) => {
          if (box.current) reveal(box.current);
          onFocus?.(e);
        }}
        style={[
          inputStyle,
          { borderColor: error ? color.danger : color.hairline },
          rest.style,
        ]}
        placeholderTextColor={color.inkQuaternary}
      />
      {error ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="footnote" tone="tertiary">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

export function AuthButton({
  label,
  onPress,
  busy,
  disabled,
  variant = "primary",
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  variant?: "primary" | "secondary";
}) {
  const primary = variant === "primary";
  const inert = !!(busy || disabled);
  return (
    <PressableScale
      onPress={onPress}
      disabled={inert}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!busy, disabled: inert }}
      style={{
        backgroundColor: primary ? color.wine : color.fill,
        borderRadius: radius.control,
        minHeight: 48,
        paddingVertical: space.md,
        alignItems: "center",
        justifyContent: "center",
        opacity: inert ? 0.6 : 1,
      }}
    >
      {busy ? (
        <ActivityIndicator color={primary ? color.onWine : color.inkSecondary} />
      ) : (
        <AppText variant="bodyMedium" tone={primary ? "onWine" : "primary"}>
          {label}
        </AppText>
      )}
    </PressableScale>
  );
}

/** A tappable line of text — "Forgot password?", "Create an account". */
export function AuthLink({
  label,
  onPress,
  align = "center",
}: {
  label: string;
  onPress: () => void;
  align?: "left" | "center";
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="link"
      style={{ minHeight: 44, justifyContent: "center" }}
    >
      <AppText variant="footnote" tone="wine" align={align}>
        {label}
      </AppText>
    </PressableScale>
  );
}

/** The banner an auth screen shows when a whole submit failed. */
export function AuthNotice({
  tone,
  children,
}: {
  tone: "danger" | "success" | "warning";
  children: React.ReactNode;
}) {
  const background =
    tone === "danger"
      ? color.dangerTint
      : tone === "success"
        ? color.successTint
        : color.warningTint;
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      style={{
        backgroundColor: background,
        borderRadius: radius.control,
        padding: space.lg,
        gap: space.xs,
      }}
    >
      {children}
    </View>
  );
}

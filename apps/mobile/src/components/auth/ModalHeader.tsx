import React from "react";
import { Stack, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, font } from "@/design/tokens";

/** Close the screen, or go home when a link or a replace opened it first. */
export function useClose(): () => void {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace("/"));
}

/** The title bar of the account screens: a name and a way out. */
export function ModalHeader({ title }: { title: string }) {
  const close = useClose();
  return (
    <Stack.Screen
      options={{
        headerShown: true,
        title,
        headerStyle: { backgroundColor: color.surface },
        headerTitleStyle: {
          fontFamily: font.sansSemiBold,
          fontSize: 17,
          color: color.ink,
        },
        headerLeft: () => (
          <PressableScale
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={{
              width: 44,
              height: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="close" size={24} color={color.inkSecondary} />
          </PressableScale>
        ),
      }}
    />
  );
}

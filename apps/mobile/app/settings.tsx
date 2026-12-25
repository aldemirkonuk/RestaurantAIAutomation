import React, { useCallback, useEffect, useState } from "react";
import { AppState, Linking, ScrollView, Switch, View } from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import { AppText } from "@/components/ui/AppText";
import { Card, Hairline } from "@/components/ui/Screen";
import { AuthButton, AuthLink } from "@/components/auth/AuthShell";
import { LinkRow } from "@/components/auth/LinkRow";
import { ModalHeader } from "@/components/auth/ModalHeader";
import { haptic } from "@/design/haptics";
import { color, space } from "@/design/tokens";
import { useSession } from "@/state/session";
import {
  disablePush,
  enablePush,
  pushState,
  type PushResult,
} from "@/state/pushDevice";
import { trackGuidance } from "@/guidance/analytics";

const PUSH_NOTE: Record<Exclude<PushResult, "on">, string> = {
  denied: "Notifications are blocked for Mudavym on this phone.",
  unsupported: "This device can't receive notifications.",
  failed: "Couldn't change this. Check your connection and try again.",
};

function PushCard({ userId }: { userId: string }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Exclude<PushResult, "on"> | null>(null);

  const read = useCallback(async () => {
    const state = await pushState(userId);
    setOn(state === "on");
    setProblem((prev) =>
      state === "blocked" ? "denied" : prev === "denied" ? null : prev,
    );
  }, [userId]);

  // Read again on return: the person may have just changed the phone's setting.
  useEffect(() => {
    void read();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void read();
    });
    return () => sub.remove();
  }, [read]);

  const change = async (wanted: boolean) => {
    setBusy(true);
    setProblem(null);
    if (wanted) {
      const result = await enablePush(userId);
      setOn(result === "on");
      if (result === "on") haptic.confirm();
      else {
        haptic.warn();
        setProblem(result);
      }
    } else if (await disablePush(userId)) {
      setOn(false);
      haptic.confirm();
    } else {
      haptic.warn();
      setProblem("failed");
    }
    setBusy(false);
  };

  return (
    <Card style={{ gap: space.sm }}>
      <View
        style={{
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.md,
        }}
      >
        <View style={{ flex: 1 }}>
          <AppText variant="body">Notifications</AppText>
          <AppText variant="footnote" tone="secondary">
            Urgent alerts on this phone.
          </AppText>
        </View>
        <Switch
          accessibilityLabel="Notifications on this phone"
          value={on}
          disabled={busy}
          onValueChange={(wanted) => {
            void change(wanted);
          }}
          trackColor={{ true: color.wineStrong, false: color.inkQuaternary }}
        />
      </View>
      {problem ? (
        <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
          {PUSH_NOTE[problem]}
        </AppText>
      ) : null}
      {problem === "denied" ? (
        <AuthLink
          label="Open phone settings"
          align="left"
          onPress={() => void Linking.openSettings()}
        />
      ) : null}
    </Card>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const signOut = useSession((s) => s.signOut);
  const refreshUser = useSession((s) => s.refreshUser);

  return (
    <>
      <ModalHeader title="Settings" />
      <ScrollView
        style={{ backgroundColor: color.surfaceSecondary }}
        contentContainerStyle={{ padding: space.lg, gap: space.md }}
      >
        <Card style={{ gap: space.sm }}>
          {user ? (
            <>
              <AppText variant="headline">{user.name ?? user.email}</AppText>
              {user.name ? (
                <AppText variant="footnote" tone="secondary">
                  {user.email}
                </AppText>
              ) : null}
              {user.role ? (
                <AppText
                  variant="footnote"
                  tone="secondary"
                  style={{ textTransform: "capitalize" }}
                >
                  {user.role}
                </AppText>
              ) : null}
              <Hairline />
              <LinkRow
                label="Switch restaurant"
                onPress={() => {
                  // Drop the tabs first, so none is left showing the old house.
                  if (router.canDismiss()) router.dismissAll();
                  router.replace("/choose-house");
                }}
              />
            </>
          ) : (
            <>
              <AppText variant="footnote" tone="secondary">
                Couldn't load your account.
              </AppText>
              <AuthLink
                label="Try again"
                align="left"
                onPress={() => void refreshUser()}
              />
            </>
          )}
        </Card>

        {user ? <PushCard userId={user.id} /> : null}

        <Card style={{ gap: space.xs }}>
          <LinkRow
            label="Help"
            onPress={() => {
              trackGuidance("learn_opened", { mode: "settings" });
              router.push("/help");
            }}
          />
          <Hairline />
          <LinkRow label="Privacy" onPress={() => router.push("/privacy")} />
        </Card>

        <AuthButton
          label="Sign out"
          variant="secondary"
          onPress={() => void signOut()}
        />

        <AppText variant="caption" tone="tertiary" align="center">
          Mudavym {Constants.expoConfig?.version ?? ""}
        </AppText>
      </ScrollView>
    </>
  );
}

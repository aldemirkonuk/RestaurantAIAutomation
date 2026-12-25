import React, { useState } from "react";
import { Linking, ScrollView } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { Card } from "@/components/ui/Screen";
import { AuthButton, AuthLink } from "@/components/auth/AuthShell";
import { ModalHeader, useClose } from "@/components/auth/ModalHeader";
import { WEB_URL } from "@/config";
import { color, space } from "@/design/tokens";
import { trackGuidance } from "@/guidance/analytics";
import { useGuidanceOptional } from "@/guidance/GuidanceProvider";

/**
 * The one step a new house still needs: its wine list. It is imported on the
 * web, so the phone opens that page, or says where it is.
 */
export default function GetStartedScreen() {
  const close = useClose();
  const guidance = useGuidanceOptional();
  const [unopened, setUnopened] = useState(false);

  if (guidance?.onboarding?.menu_uploaded) {
    return (
      <>
        <ModalHeader title="Get started" />
        <ScrollView
          style={{ backgroundColor: color.surfaceSecondary }}
          contentContainerStyle={{ padding: space.lg }}
        >
          <Card style={{ gap: space.md }}>
            <AppText variant="title">Your wine list is in.</AppText>
            <AuthButton label="Go to Today" onPress={close} />
          </Card>
        </ScrollView>
      </>
    );
  }

  const openWeb = async () => {
    trackGuidance("guide_card_clicked", { cardId: "activate-web" });
    try {
      await Linking.openURL(`${WEB_URL}/get-started?tab=activate`);
    } catch {
      setUnopened(true);
    }
  };

  return (
    <>
      <ModalHeader title="Get started" />
      <ScrollView
        style={{ backgroundColor: color.surfaceSecondary }}
        contentContainerStyle={{ padding: space.lg }}
      >
        <Card style={{ gap: space.md }}>
          <AppText variant="title">Add your wine list</AppText>
          <AppText variant="body" tone="secondary">
            {WEB_URL
              ? "Scan it, upload it or type it in, in your browser. It shows up here when it's done."
              : "Open Mudavym on a computer and choose Get started. It shows up here when it's done."}
          </AppText>
          {unopened ? (
            <AppText variant="footnote" tone="danger">
              Couldn't open the browser. Open Mudavym on a computer instead.
            </AppText>
          ) : null}
          {WEB_URL ? (
            <>
              <AuthButton label="Open in browser" onPress={() => void openWeb()} />
              <AuthLink label="Later" onPress={close} />
            </>
          ) : (
            <AuthButton label="Done" onPress={close} />
          )}
        </Card>
      </ScrollView>
    </>
  );
}

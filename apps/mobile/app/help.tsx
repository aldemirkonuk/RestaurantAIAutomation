import React, { useState } from "react";
import { ScrollView } from "react-native";
import { useRouter } from "expo-router";
import { AppText } from "@/components/ui/AppText";
import { Card } from "@/components/ui/Screen";
import { AuthButton, AuthLink } from "@/components/auth/AuthShell";
import { LinkRow } from "@/components/auth/LinkRow";
import { ModalHeader } from "@/components/auth/ModalHeader";
import { color, space } from "@/design/tokens";
import { trackGuidance } from "@/guidance/analytics";
import { useGuidanceOptional } from "@/guidance/GuidanceProvider";
import { PAGE_TOUR_IDS, TOUR_LABELS, type PageTourId } from "@/guidance/types";

const TOUR_HREF: Record<PageTourId, "/" | "/cellar" | "/supply"> = {
  dashboard: "/",
  inventory: "/cellar",
  orders: "/supply",
};

export default function HelpScreen() {
  const router = useRouter();
  const guidance = useGuidanceOptional();
  const [tipsBack, setTipsBack] = useState(false);

  return (
    <>
      <ModalHeader title="Help" />
      <ScrollView
        style={{ backgroundColor: color.surfaceSecondary }}
        contentContainerStyle={{ padding: space.lg, gap: space.md }}
      >
        <Card style={{ gap: space.md }}>
          <AppText variant="headline">Ask your books</AppText>
          <AppText variant="footnote" tone="secondary">
            Stock, orders and deliveries, in your own words.
          </AppText>
          <AuthButton
            label="Ask a question"
            onPress={() => {
              trackGuidance("wine_agent_opened", { source: "help" });
              router.push("/wine-agent");
            }}
          />
        </Card>

        <Card style={{ gap: space.xs }}>
          <AppText variant="headline">Show me around</AppText>
          {PAGE_TOUR_IDS.map((id) => (
            <LinkRow
              key={id}
              label={TOUR_LABELS[id]}
              icon="play-circle"
              onPress={() => {
                // The tour talks about that screen, so it opens on it.
                if (router.canDismiss()) router.dismissAll();
                router.navigate(TOUR_HREF[id]);
                guidance?.startTour(id);
              }}
            />
          ))}
          {tipsBack ? (
            <AppText variant="footnote" tone="secondary">
              Tips are back on.
            </AppText>
          ) : (
            <AuthLink
              label="Show the tips again"
              align="left"
              onPress={() => {
                guidance?.resetTips();
                setTipsBack(true);
              }}
            />
          )}
        </Card>

        <Card>
          <LinkRow
            label="Add your wine list"
            onPress={() => router.push("/get-started")}
          />
        </Card>
      </ScrollView>
    </>
  );
}

import React from "react";
import { View } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, radius, space } from "@/design/tokens";
import { useOutbox, type OutboxEntry } from "@/state/outbox";

/** What this phone still owes the server for one order. */
export function QueuedNote({ entries }: { entries: OutboxEntry[] }) {
  if (!entries.length) return null;
  return (
    <View style={{ gap: space.sm }}>
      {entries.map((e) => {
        const failed = e.status === "failed";
        return (
          <View
            key={e.id}
            accessibilityLiveRegion="polite"
            style={{
              backgroundColor: !failed
                ? color.fill
                : e.alreadyDone
                  ? color.warningTint
                  : color.dangerTint,
              borderRadius: radius.control,
              padding: space.md,
              gap: space.xs,
            }}
          >
            <AppText variant="bodyMedium">
              {!failed
                ? e.attempts > 0
                  ? `${e.label}: saved here, not sent yet`
                  : `${e.label}: sending`
                : e.alreadyDone
                  ? `${e.label}: already done`
                  : `${e.label}: not accepted`}
            </AppText>
            {e.lastError || (!failed && e.attempts > 0) ? (
              <AppText variant="footnote" tone="secondary">
                {e.lastError ?? "It goes by itself when there is signal."}
              </AppText>
            ) : null}
            {failed || e.attempts > 0 ? (
              <View style={{ flexDirection: "row", gap: space.xl }}>
                {!e.alreadyDone ? (
                  <NoteAction
                    label="Try now"
                    about={e.label}
                    onPress={() =>
                      failed
                        ? useOutbox.getState().retryFailed(e.id)
                        : useOutbox.getState().flush()
                    }
                  />
                ) : null}
                {failed ? (
                  <NoteAction
                    label={e.pageKeys?.length ? "Delete photos" : "Dismiss"}
                    about={e.label}
                    onPress={() => useOutbox.getState().dismissFailed(e.id)}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function NoteAction({
  label,
  about,
  onPress,
}: {
  label: string;
  about: string;
  onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={`${label}: ${about}`}
      accessibilityRole="button"
      style={{ minHeight: 44, justifyContent: "center" }}
    >
      <AppText variant="bodyMedium" tone="wine">
        {label}
      </AppText>
    </PressableScale>
  );
}

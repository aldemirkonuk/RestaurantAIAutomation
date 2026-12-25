import React from "react";
import { View } from "react-native";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { freshnessWords } from "./freshness";
import { space } from "@/design/tokens";

interface StateViewProps {
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ title, message, actionLabel, onAction }: StateViewProps) {
  return (
    <View style={{ alignItems: "center", paddingVertical: space.huge, paddingHorizontal: space.xxl, gap: space.sm }}>
      <AppText variant="headline" align="center">
        {title}
      </AppText>
      {message ? (
        <AppText variant="footnote" tone="tertiary" align="center">
          {message}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} kind="quiet" style={{ marginTop: space.md }} />
      ) : null}
    </View>
  );
}

export function ErrorState({ title, message, actionLabel = "Try again", onAction }: StateViewProps) {
  return (
    <View style={{ alignItems: "center", paddingVertical: space.huge, paddingHorizontal: space.xxl, gap: space.sm }}>
      <AppText variant="headline" align="center">
        {title}
      </AppText>
      {message ? (
        <AppText variant="footnote" tone="tertiary" align="center">
          {message}
        </AppText>
      ) : null}
      {onAction ? (
        <Button label={actionLabel} onPress={onAction} kind="primary" style={{ marginTop: space.md }} />
      ) : null}
    </View>
  );
}

/**
 * One part of a screen that could not be read, said in its place. The rest of
 * the screen stays; an unread part must never look like an empty one.
 */
export function UnreadLine({ what, onRetry }: { what: string; onRetry?: () => void }) {
  return (
    <View style={{ gap: space.xs, alignItems: "flex-start" }}>
      <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">
        {what} could not be read.
      </AppText>
      {onRetry ? <Button label="Try again" kind="plain" onPress={onRetry} /> : null}
    </View>
  );
}

/**
 * Freshness label for offline-persisted data: "as of 18 min ago". With
 * `failed`, says the last refresh did not work, however young the data is.
 */
export function FreshnessLabel({
  updatedAt,
  failed = false,
  align = "center",
}: {
  updatedAt: number | null;
  failed?: boolean;
  align?: "left" | "center";
}) {
  const label = freshnessWords(updatedAt, Date.now(), failed);
  if (!label) return null;
  return (
    <AppText
      variant="caption"
      tone={failed ? "warning" : "tertiary"}
      align={align}
      style={{ paddingVertical: space.xs }}
    >
      {label}
    </AppText>
  );
}

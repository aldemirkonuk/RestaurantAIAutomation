import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card, Screen } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/StateViews";
import { BinBreath } from "@/components/cellar/BinBreath";
import { CheckStep } from "@/components/cellar/receiving/CheckStep";
import { CountStep, type Change } from "@/components/cellar/receiving/CountStep";
import { PaperStep } from "@/components/cellar/receiving/PaperStep";
import { RejectedStep } from "@/components/cellar/receiving/RejectedStep";
import { ThumbButton } from "@/components/cellar/receiving/controls";
import { HoldButton } from "@/components/supply/HoldButton";
import { QueuedNote } from "@/components/supply/QueuedNote";
import { color, radius, space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { useOrder } from "@/api/queries";
import type { ProcurementOrder } from "@/api/types";
import { useFeedLocal } from "@/state/feedLocal";
import { useOrderQueue } from "@/state/outbox";
import { useSession } from "@/state/session";
import { heldApproval, type HoldPhase } from "@/lib/heldApproval";
import {
  draftKey,
  loadDraft,
  pruneDrafts,
  saveDraft,
  STEPS,
  type ReceivingDraft,
  type ReceivingStep,
} from "@/lib/receivingDraft";
import { receivingFigures, stepBlock } from "@/lib/receivingRequest";
import { isReceipt, sendReceipt } from "@/lib/sendReceipt";

const STEP_TITLE: Record<ReceivingStep, string> = {
  count: "Count the good ones",
  rejected: "Any to reject?",
  paper: "The invoice",
  check: "Check and record",
};

/**
 * Receiving a delivery, one job at a time: count, reject, photograph, record.
 *
 * Every touch is saved on the phone, so a call, a closed app or a refused
 * receipt never costs the count. The server recomputes the match and derives
 * the ledger correction: what is sent is evidence, not a decision.
 */
export default function ReceivingScreen() {
  const { orderId, feedItemId } = useLocalSearchParams<{
    orderId: string;
    feedItemId?: string;
  }>();
  const user = useSession((s) => s.user);
  const { data: order, isError, refetch } = useOrder(orderId);

  return (
    <Screen>
      <Header order={order} />
      {!order || !user?.restaurantId ? (
        isError ? (
          <ErrorState
            title="Couldn't load this delivery"
            onAction={() => refetch()}
          />
        ) : (
          <View style={{ padding: space.lg }}>
            <Card style={{ gap: space.md }}>
              <Skeleton width={220} height={22} />
              <Skeleton width={140} height={14} />
            </Card>
          </View>
        )
      ) : (
        <Receiving
          // Another order, person or house is another count.
          key={draftKey(user.id, user.restaurantId, order.id)}
          storageKey={draftKey(user.id, user.restaurantId, order.id)}
          order={order}
          feedItemId={typeof feedItemId === "string" ? feedItemId : undefined}
          reload={() => refetch()}
        />
      )}
    </Screen>
  );
}

function Header({ order }: { order?: ProcurementOrder }) {
  const router = useRouter();
  const under = [order?.wineName ? order.orderNumber : null, order?.providerName]
    .filter(Boolean)
    .join("  ·  ");
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: space.sm,
        paddingRight: space.lg,
      }}
    >
      <PressableScale
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel="Back. Your count is kept."
        style={{ padding: space.md }}
      >
        <Ionicons name="chevron-back" size={24} color={color.inkSecondary} />
      </PressableScale>
      <View style={{ flex: 1 }}>
        <AppText variant="wineName" numberOfLines={1}>
          {order?.wineName ?? order?.orderNumber ?? "Delivery"}
        </AppText>
        {under ? (
          <AppText variant="caption" tone="tertiary" numberOfLines={1}>
            {under}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

function Receiving({
  storageKey,
  order,
  feedItemId,
  reload,
}: {
  storageKey: string;
  order: ProcurementOrder;
  feedItemId?: string;
  reload: () => Promise<unknown>;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<ReceivingDraft>(() => {
    pruneDrafts();
    return loadDraft(storageKey);
  });
  const [resumed, setResumed] = useState(draft.savedAt > 0);
  const [unsaved, setUnsaved] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const [phase, setPhase] = useState<HoldPhase>("idle");
  const [holdError, setHoldError] = useState<string>();
  const queue = useOrderQueue(order.id);

  const latest = useRef({ draft, order });
  latest.current = { draft, order };
  const store = useCallback(
    (next: ReceivingDraft) => {
      latest.current.draft = next;
      setDraft(next);
      try {
        saveDraft(storageKey, next);
        setUnsaved(false);
      } catch {
        setUnsaved(true);
      }
    },
    [storageKey],
  );
  const change: Change = useCallback(
    (next) =>
      store({ ...latest.current.draft, ...next(latest.current.draft) }),
    [store],
  );

  const goTo = (step: ReceivingStep) => {
    setResumed(false);
    change(() => ({ step }));
  };

  const control = useMemo(
    () =>
      heldApproval({
        issue: async () => "hold",
        approve: async () => {
          const now = latest.current;
          const figures = receivingFigures(now.order, now.draft);
          const blocked = stepBlock("check", now.draft, figures);
          if (blocked) throw new Error(blocked);
          const entryId = sendReceipt(
            now.order,
            now.draft,
            figures,
            store,
            feedItemId,
          );
          if (feedItemId) {
            useFeedLocal.getState().hide(feedItemId, entryId);
            useFeedLocal.getState().markCleared();
          }
          haptic.confirm();
          setRecorded(true);
        },
        state: (next, error) => {
          setPhase(next);
          setHoldError(error);
        },
      }),
    [feedItemId, store],
  );

  useEffect(() => {
    if (!recorded) return;
    const timer = setTimeout(() => router.back(), 1100);
    return () => clearTimeout(timer);
  }, [recorded, router]);

  const waiting = queue.some(
    (e) => e.status !== "failed" && isReceipt(e.path),
  );
  if (recorded || waiting) {
    return (
      <View style={{ padding: space.lg, gap: space.md }}>
        <BinBreath breatheKey={recorded ? 1 : 0}>
          <Card style={{ alignItems: "center", gap: space.sm }}>
            <Ionicons name="checkmark-circle" size={44} color={color.success} />
            <AppText variant="title">Saved on this phone</AppText>
            <AppText variant="footnote" tone="secondary" align="center">
              {draft.accepted ?? 0} good, {draft.rejected} rejected. It is sent
              as soon as there is signal, once.
            </AppText>
          </Card>
        </BinBreath>
        <QueuedNote entries={queue.filter((e) => e.attempts > 0)} />
      </View>
    );
  }

  if (["COMPLETED", "CANCELLED", "REJECTED"].includes(order.status)) {
    return (
      <View style={{ padding: space.lg, gap: space.md }}>
        <QueuedNote entries={queue} />
        <Card style={{ gap: space.sm }}>
          <AppText variant="headline">
            {order.status === "COMPLETED"
              ? "This delivery is already recorded"
              : "This order was closed"}
          </AppText>
          <AppText variant="footnote" tone="secondary">
            Nothing more to count. Corrections are made on the web.
          </AppText>
        </Card>
      </View>
    );
  }

  const figures = receivingFigures(order, draft);
  const at = STEPS.indexOf(draft.step);
  const blocked = stepBlock(draft.step, draft, figures);
  const cannotStart =
    figures.orderedBottles == null || figures.startBottles == null;
  // Asking again changes nothing when the item is simply not kept in bottles.
  const canRetry =
    figures.orderedBottles == null || figures.startGap === "unread";

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={{ paddingHorizontal: space.lg, gap: space.sm }}>
        <View
          accessible
          accessibilityLabel={`Step ${at + 1} of ${STEPS.length}`}
          style={{ flexDirection: "row", gap: space.xs }}
        >
          {STEPS.map((s, i) => (
            <View
              key={s}
              style={{
                flex: 1,
                height: 4,
                borderRadius: radius.pill,
                backgroundColor: i <= at ? color.wine : color.fillStrong,
              }}
            />
          ))}
        </View>
        <AppText variant="title" accessibilityRole="header">
          {STEP_TITLE[draft.step]}
        </AppText>
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "space-between",
          padding: space.lg,
          gap: space.md,
        }}
      >
        {unsaved ? (
          <AppText variant="footnote" tone="danger">
            This phone has no room to keep the count. Do not close the app.
          </AppText>
        ) : null}
        {resumed ? (
          <AppText variant="footnote" tone="secondary">
            Picked up where you left off.
          </AppText>
        ) : null}
        <QueuedNote entries={queue.filter((e) => e.status === "failed")} />
        {cannotStart ? (
          <Card style={{ gap: space.md }}>
            <AppText variant="body">{blocked}</AppText>
            {canRetry ? (
              <ThumbButton label="Try again" busyLabel="Reading…" onPress={reload} />
            ) : null}
          </Card>
        ) : draft.step === "count" ? (
          <CountStep draft={draft} figures={figures} change={change} />
        ) : draft.step === "rejected" ? (
          <RejectedStep draft={draft} figures={figures} change={change} />
        ) : draft.step === "paper" ? (
          <PaperStep draft={draft} figures={figures} change={change} />
        ) : (
          <CheckStep
            draft={draft}
            figures={figures}
            change={change}
            goTo={goTo}
          />
        )}
      </ScrollView>

      {cannotStart ? null : (
        <View
          style={{
            padding: space.lg,
            gap: space.sm,
            borderTopWidth: 1,
            borderTopColor: color.hairline,
            backgroundColor: color.surface,
          }}
        >
          {blocked && draft.step !== "count" ? (
            <AppText
              variant="footnote"
              tone="secondary"
              align="center"
              accessibilityLiveRegion="polite"
            >
              {blocked}
            </AppText>
          ) : null}
          <View style={{ flexDirection: "row", gap: space.sm }}>
            {at > 0 ? (
              <ThumbButton
                label="Back"
                onPress={() => goTo(STEPS[at - 1])}
              />
            ) : null}
            <View style={{ flex: 1 }}>
              {draft.step === "check" ? (
                <HoldButton
                  control={control}
                  phase={phase}
                  error={holdError}
                  disabled={!!blocked}
                  idle={`Hold to record ${draft.accepted ?? 0} bottles`}
                  sending="Saving…"
                  done="Saved"
                  confirm={{
                    title: "Record this delivery?",
                    message: `${draft.accepted ?? 0} good, ${draft.rejected} rejected.`,
                    action: "Record",
                  }}
                />
              ) : (
                <ThumbButton
                  primary
                  disabled={!!blocked}
                  label={
                    draft.step === "count"
                      ? figures.needsBase
                        ? "Choose first"
                        : draft.accepted == null
                          ? "Count first"
                          : `${draft.accepted} good, next`
                      : draft.step === "rejected"
                        ? draft.rejected
                          ? `${draft.rejected} rejected, next`
                          : "None rejected, next"
                        : draft.pages.length || draft.pagesSent
                          ? "Next"
                          : "Go on without a photo"
                  }
                  onPress={() => goTo(STEPS[at + 1])}
                />
              )}
            </View>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

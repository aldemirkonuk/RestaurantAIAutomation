import React, { useCallback, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type RequestScope } from "@/api/client";
import { useOrder } from "@/api/queries";
import { useSession } from "@/state/session";
import { ModalHeader, useClose } from "@/components/auth/ModalHeader";
import { AppText } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { Card, Hairline } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/StateViews";
import { STATUS_LABEL } from "@/components/supply/OrderRow";
import { DraftSendSeal } from "@/components/supply/DraftSendSeal";
import { DraftAskSeal } from "@/components/supply/DraftAskSeal";
import { orderAmount, orderQuantityWords } from "@/lib/orderWords";
import { holdAct, standingLines, type SendOrAsk, type SendRequest } from "@/lib/sendStanding";
import { color, font, radius, space } from "@/design/tokens";

type Draft = {
  id: string;
  content: string | null;
  provider_name: string | null;
  provider_email: string | null;
  /** A staff member's request waiting on this draft (founder, 2026-09-21). */
  send_request?: SendRequest | null;
  /** Blanks the send cannot fill: the gateway refuses a letter with one. */
  at_send?: { unfillable?: string[] } | null;
};

/** Who the letter goes to, where it stands, and the order it is about. */
function DraftHead({
  orderId,
  vendor,
  address,
  state,
}: {
  orderId: string;
  vendor?: string | null;
  /** Left out when there is no letter to address. */
  address?: string | null;
  state: string;
}) {
  const { data: order, isError } = useOrder(orderId);
  const quantity = order ? orderQuantityWords(order) : null;
  const amount = order ? orderAmount(order) : null;
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ gap: space.xs }}>
        <AppText variant="caption" tone="wine">
          {state}
        </AppText>
        <AppText variant="headline">
          {vendor ?? order?.providerName ?? "Vendor not named"}
        </AppText>
        {address !== undefined ? (
          <AppText variant="footnote" tone={address ? "secondary" : "danger"}>
            {address ?? "No email address on file. Add one on the web."}
          </AppText>
        ) : null}
      </View>
      <Hairline />
      {order ? (
        <View style={{ flexDirection: "row", gap: space.md, alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: space.xs }}>
            <AppText variant="wineName">
              {order.wineName ?? order.orderNumber ?? "Order"}
            </AppText>
            {quantity ? (
              <AppText variant="footnote" tone="secondary">
                {quantity}
              </AppText>
            ) : null}
            <AppText variant="footnote" tone="secondary">
              {[
                order.wineName ? order.orderNumber : null,
                STATUS_LABEL[order.status] ?? order.status,
              ]
                .filter(Boolean)
                .join("  ·  ")}
            </AppText>
          </View>
          {amount ? (
            <AppText
              variant="bodyMedium"
              style={{ fontVariant: ["tabular-nums"], lineHeight: 24 }}
            >
              {amount}
            </AppText>
          ) : null}
        </View>
      ) : isError ? (
        <AppText variant="footnote" tone="secondary">
          The order could not be read.
        </AppText>
      ) : (
        <Skeleton width={200} height={18} />
      )}
    </Card>
  );
}

function DraftEditor({
  draft,
  orderId,
  scope,
  sendOrAsk,
  reload,
}: {
  draft: Draft;
  orderId: string;
  scope: RequestScope;
  /** Whether this person's hold sends or asks a manager; null = not readable. */
  sendOrAsk: SendOrAsk | null;
  reload: () => Promise<unknown>;
}) {
  const close = useClose();
  const [content, setContent] = useState(draft.content ?? "");
  const [asked, setAsked] = useState<string | null>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  // Stable: a new function here would rebuild the seal in the middle of a hold.
  const sent = useCallback(() => closeRef.current(), []);
  const onAsked = useCallback((says: string) => setAsked(says), []);
  const act = holdAct(sendOrAsk);
  const request = draft.send_request ?? null;
  // The seal binds copies: a manager releasing a staff member's request holds
  // over the copies they chose.
  const cc = request?.current ? request.ccEmails : [];
  const lines = standingLines(sendOrAsk, request, { failed: sendOrAsk === null });
  const blanks = (draft.at_send?.unfillable ?? []).filter((slot) =>
    content.includes(slot),
  );
  const missing = !draft.provider_email
    ? "This vendor has no email address, so the letter cannot go."
    : !content.trim()
      ? "Write the letter first."
      : blanks.length
        ? `Fill in ${blanks.join(", ")} before it goes.`
        : null;

  // The bar sits above the keyboard: what is over this view (the header, and
  // on an iPhone the gap above the sheet) is the rest of the window.
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [above, setAbove] = useState(0);
  return (
    <View
      style={{ flex: 1 }}
      onLayout={(e) => setAbove(Math.max(0, height - e.nativeEvent.layout.height))}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={above}
        style={{ flex: 1, backgroundColor: color.surfaceSecondary }}
      >
        <ScrollView
          contentContainerStyle={{ padding: space.lg, gap: space.md }}
          keyboardShouldPersistTaps="handled"
        >
          <DraftHead
            orderId={orderId}
            vendor={draft.provider_name}
            address={draft.provider_email}
            state={
              asked || (request?.current && act === "ask")
                ? "Waiting for a manager to send it"
                : "Letter waiting, not sent"
            }
          />
          {lines.map((line) => (
            <AppText key={line} variant="footnote" tone="secondary">
              {line}
            </AppText>
          ))}
          <TextInput
            multiline
            scrollEnabled={false}
            value={content}
            onChangeText={setContent}
            accessibilityLabel="The letter"
            placeholder="Write the letter"
            placeholderTextColor={color.inkQuaternary}
            style={{
              minHeight: 220,
              padding: space.lg,
              borderRadius: radius.card,
              borderWidth: 1,
              borderColor: color.hairline,
              backgroundColor: color.surface,
              fontSize: 16,
              lineHeight: 24,
              fontFamily: font.sans,
              color: color.ink,
              textAlignVertical: "top",
            }}
          />
        </ScrollView>
        <View
          style={{
            padding: space.lg,
            paddingBottom: Math.max(space.lg, insets.bottom),
            gap: space.sm,
            borderTopWidth: 1,
            borderTopColor: color.hairline,
            backgroundColor: color.surface,
          }}
        >
          {asked ? (
            <AppText variant="bodyMedium" align="center" accessibilityLiveRegion="polite">
              {asked}
            </AppText>
          ) : missing ? (
            <AppText variant="footnote" tone="danger" align="center">
              {missing}
            </AppText>
          ) : act === null ? (
            <Button label="Read again" busyLabel="Reading…" kind="primary" onPress={reload} />
          ) : (
            <>
              <AppText variant="footnote" tone="secondary" align="center">
                {act === "ask"
                  ? "A manager sends it. Your hold only asks them."
                  : "It goes to the vendor at once. It needs signal."}
              </AppText>
              {act === "send" ? (
                <DraftSendSeal
                  orderId={orderId}
                  body={content}
                  recipient={draft.provider_email!}
                  ccEmails={cc}
                  scope={scope}
                  onApproved={sent}
                />
              ) : (
                <DraftAskSeal
                  orderId={orderId}
                  body={content}
                  scope={scope}
                  onAsked={onAsked}
                />
              )}
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

export default function DraftReviewScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const router = useRouter();
  const session = useSession();
  const scope = {
    userId: session.user?.id ?? "",
    restaurantId: session.user?.restaurantId ?? "",
  };
  const draft = useQuery({
    queryKey: ["draft", orderId, scope.restaurantId, scope.userId],
    queryFn: () =>
      api<{ draft: Draft | null; sendOrAsk?: SendOrAsk }>(`/procurement/orders/${orderId}/draft`, {
        scope,
      }),
    enabled: !!orderId && !!scope.restaurantId && session.status === "signedIn",
  });
  const waiting = draft.data?.draft;
  return (
    <>
      <ModalHeader title="Vendor letter" />
      {waiting ? (
        <DraftEditor
          key={`${scope.restaurantId}:${scope.userId}:${waiting.id}`}
          draft={waiting}
          orderId={orderId}
          scope={scope}
          sendOrAsk={draft.data?.sendOrAsk ?? null}
          reload={() => draft.refetch()}
        />
      ) : (
        <View
          style={{
            flex: 1,
            padding: space.lg,
            gap: space.lg,
            backgroundColor: color.surfaceSecondary,
          }}
        >
          {draft.isError ? (
            <ErrorState
              title="Could not read the letter"
              message="Nothing was sent. Check your connection and try again."
              onAction={() => draft.refetch()}
            />
          ) : draft.isPending ? (
            <Card style={{ gap: space.md }}>
              <Skeleton width={120} height={12} />
              <Skeleton width={220} height={20} />
              <Skeleton width="100%" height={120} />
            </Card>
          ) : (
            <>
              <DraftHead orderId={orderId} state="No letter waiting" />
              <AppText variant="body" tone="secondary">
                It was sent or put away already. What was written to this vendor
                is kept with the order.
              </AppText>
              <Button
                label="Open the order"
                kind="primary"
                onPress={() =>
                  router.replace({ pathname: "/supply/[id]", params: { id: orderId } })
                }
              />
            </>
          )}
        </View>
      )}
    </>
  );
}

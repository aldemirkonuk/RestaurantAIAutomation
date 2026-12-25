import React, { useMemo, useState } from "react";
import { api, type RequestScope } from "@/api/client";
import { queryClient } from "@/lib/queryClient";
import { draftReplyApproval } from "@/lib/draftReplyApproval";
import { haptic } from "@/design/haptics";
import { HoldButton } from "@/components/supply/HoldButton";
import type { HoldPhase } from "@/lib/heldApproval";

export function DraftSendSeal({
  orderId,
  body,
  recipient,
  ccEmails,
  scope: reviewScope,
  onApproved,
}: {
  orderId: string;
  body: string;
  recipient: string;
  /** A staff member's request carries their copies; the seal binds copies. */
  ccEmails?: string[];
  scope: RequestScope;
  onApproved: () => void;
}) {
  const [phase, setPhase] = useState<HoldPhase>("idle");
  const [error, setError] = useState<string>();
  const control = useMemo(() => {
    return draftReplyApproval({
      orderId, body, recipient, ccEmails, scope: reviewScope, request: api,
      onApproved: async () => {
        haptic.confirm();
        await Promise.all([queryClient.invalidateQueries({ queryKey: ["orders"] }), queryClient.invalidateQueries({ queryKey: ["mobile", "feed"] })]);
        onApproved();
      },
      state: (next, message) => {
        setPhase(next);
        setError(message);
      },
    });
  }, [
    orderId,
    body,
    recipient,
    ccEmails,
    reviewScope.userId,
    reviewScope.restaurantId,
    onApproved,
  ]);
  return (
    <HoldButton
      control={control}
      phase={phase}
      error={error}
      idle="Hold to send draft"
      sending="Sending…"
      done="Sent"
      confirm={{
        title: "Send this draft?",
        message: `Send the displayed letter to ${recipient}?`,
        action: "Send draft",
      }}
    />
  );
}

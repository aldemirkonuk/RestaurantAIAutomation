import React, { useMemo, useState } from "react";
import { api, type RequestScope } from "@/api/client";
import { queryClient } from "@/lib/queryClient";
import { draftSendRequest } from "@/lib/draftSendRequest";
import { haptic } from "@/design/haptics";
import { HoldButton } from "@/components/supply/HoldButton";
import type { HoldPhase } from "@/lib/heldApproval";

/**
 * A staff member's hold on the phone: ask a manager to send this letter
 * (founder, 2026-09-21: "Staff ask, manager sends"). The same hold gesture as
 * `DraftSendSeal`, but nothing is minted and nothing leaves the house — the
 * exact words shown become the version and the owners and managers are told.
 */
export function DraftAskSeal({
  orderId,
  body,
  ccEmails,
  scope: reviewScope,
  onAsked,
}: {
  orderId: string;
  body: string;
  ccEmails?: string[];
  scope: RequestScope;
  onAsked: (says: string) => void;
}) {
  const [phase, setPhase] = useState<HoldPhase>("idle");
  const [error, setError] = useState<string>();
  const control = useMemo(
    () =>
      draftSendRequest({
        orderId,
        body,
        ccEmails,
        scope: reviewScope,
        request: api,
        onAsked: async (says) => {
          haptic.confirm();
          await queryClient.invalidateQueries({ queryKey: ["draft"] });
          onAsked(says);
        },
        state: (next, message) => {
          setPhase(next);
          setError(message);
        },
      }),
    [orderId, body, ccEmails, reviewScope.userId, reviewScope.restaurantId, onAsked],
  );
  return (
    <HoldButton
      control={control}
      phase={phase}
      error={error}
      idle="Hold to ask a manager to send it"
      sending="Asking…"
      done="Asked"
      confirm={{
        title: "Ask a manager?",
        message:
          "Ask a manager to send the displayed letter? Nothing is sent until they do.",
        action: "Ask",
      }}
    />
  );
}

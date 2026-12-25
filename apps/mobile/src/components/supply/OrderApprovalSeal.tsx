import React, { useMemo, useState } from "react";
import { api, ApiError, type RequestScope } from "@/api/client";
import { feedKey, pulseKey } from "@/api/queries";
import { useSession } from "@/state/session";
import { queryClient } from "@/lib/queryClient";
import { heldApproval, type HoldPhase } from "@/lib/heldApproval";
import { haptic } from "@/design/haptics";
import { HoldButton } from "@/components/supply/HoldButton";

export function OrderApprovalSeal({
  orderId,
  onApproved,
}: {
  orderId: string;
  onApproved: () => void;
}) {
  const [phase, setPhase] = useState<HoldPhase>("idle");
  const [error, setError] = useState<string>();
  const control = useMemo(() => {
    let scope: RequestScope;
    return heldApproval({
      issue: async () => {
        const session = useSession.getState();
        if (
          session.status !== "signedIn" ||
          !session.user?.id ||
          !session.user.restaurantId
        )
          throw new Error("Unlock this branch before approving.");
        scope = {
          userId: session.user.id,
          restaurantId: session.user.restaurantId,
        };
        const result = await api<{ challenge: string }>(
          `/procurement/orders/${orderId}/seal-challenge`,
          { method: "POST", scope },
        );
        return result.challenge;
      },
      approve: async (challenge) => {
        try {
          await api(`/procurement/orders/${orderId}/approve`, {
            method: "POST",
            scope,
            sealChallenge: challenge,
          });
        } catch (error) {
          if (error instanceof ApiError) throw error;
          // No answer came back, so the order may or may not be approved.
          void queryClient.invalidateQueries({ queryKey: ["orders"] });
          throw new Error(
            "The approval could not be confirmed. Check the order's status before holding again.",
          );
        }
        haptic.confirm();
        void queryClient.invalidateQueries({ queryKey: [...feedKey] });
        void queryClient.invalidateQueries({ queryKey: [...pulseKey] });
        await queryClient.invalidateQueries({ queryKey: ["orders"] });
        onApproved();
      },
      state: (next, message) => {
        setPhase(next);
        setError(message);
      },
    });
  }, [orderId, onApproved]);
  return (
    <HoldButton
      control={control}
      phase={phase}
      error={error}
      idle="Hold to approve order"
      sending="Approving…"
      done="Approved"
      confirm={{
        title: "Approve this order?",
        message: "Confirm the vendor, quantity and amount shown on this order.",
        action: "Approve order",
      }}
    />
  );
}

import React, { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { AppText } from "@/components/ui/AppText";
import {
  AuthButton,
  AuthLink,
  AuthNotice,
  AuthShell,
} from "@/components/auth/AuthShell";
import { space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { useSession } from "@/state/session";
import { describeInviteRejection, normalizeInviteCode } from "@/auth/inviteCode";
import { authErrorMessage, statusOf } from "@/auth/outcomes";
import { ApiError } from "@/api/client";
import { acceptInvite, fetchInvitePreview, type InvitePreview } from "@/api/auth";

/**
 * The invite landing screen — preview first, commit second.
 *
 * `invite-landing.md` §1a asks for four things and each is a distinct state
 * below: preview the invite before committing, a signed-out pair of ways in
 * that both return here, a one-tap accept for a session that already exists,
 * and a dead-end card for a code that cannot be used.
 *
 * The subtlety worth naming is **"already a member counts as success."** The
 * gateway's `acceptInviteAsExistingUser` may answer that you are already on
 * the team; rendering that as an error would tell a member of the restaurant
 * they are not one. It is treated as the same outcome as a fresh accept.
 */
export default function InviteLandingScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string }>();
  const status = useSession((s) => s.status);
  const chooseHouse = useSession((s) => s.chooseHouse);

  const code = normalizeInviteCode(params.code ?? "");

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [joined, setJoined] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchInvitePreview(code)
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .catch((e) => {
        if (!cancelled) setError(authErrorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [code, attempt]);

  const accept = async () => {
    if (accepting) return;
    setAccepting(true);
    setError(null);
    let houseId: string | undefined;
    try {
      houseId = (await acceptInvite(code)).restaurantId;
    } catch (e) {
      // 409 is "you are already on this team": the person is exactly where the
      // invite was trying to put them, and the answer names the house.
      if (statusOf(e) !== 409) {
        setError(authErrorMessage(e));
        setAccepting(false);
        haptic.warn();
        return;
      }
      const body = e instanceof ApiError ? e.body : undefined;
      const named = (body as { restaurantId?: unknown } | null | undefined)
        ?.restaurantId;
      houseId = typeof named === "string" ? named : undefined;
    }
    haptic.confirm();
    // Accepting mints no session, so the phone would stay in its old house.
    if (houseId && (await chooseHouse(houseId))) {
      if (router.canDismiss()) router.dismissAll();
      router.replace("/");
      return;
    }
    setJoined(true);
    setAccepting(false);
  };

  if (loading) {
    return (
      <AuthShell title="Checking that invite…">
        <View style={{ paddingVertical: space.xxl }}>
          <ActivityIndicator />
        </View>
      </AuthShell>
    );
  }

  if (joined) {
    const name = preview?.valid ? (preview.restaurant ?? "the team") : "the team";
    return (
      <AuthShell title="You're in." intro={`${name} is on your account.`}>
        <AuthButton
          label="Choose a restaurant"
          onPress={() => router.replace("/choose-house")}
        />
      </AuthShell>
    );
  }

  if (!preview && error) {
    return (
      <AuthShell title="Couldn't check the invite.">
        <AuthNotice tone="warning">
          <AppText variant="footnote">{error}</AppText>
        </AuthNotice>
        <AuthButton label="Try again" onPress={() => setAttempt((n) => n + 1)} />
      </AuthShell>
    );
  }

  if (!preview || preview.valid === false) {
    return (
      <AuthShell title="That invite won't work.">
        <AuthNotice tone="danger">
          <AppText variant="footnote" tone="danger">
            {describeInviteRejection(preview?.reason)}
          </AppText>
        </AuthNotice>
        <AuthButton
          label={status === "signedIn" ? "Back to the app" : "Back to sign in"}
          onPress={() => router.replace(status === "signedIn" ? "/" : "/login")}
        />
      </AuthShell>
    );
  }

  const where = preview.restaurant ?? preview.organization ?? "a restaurant";
  const intro = [
    preview.inviter ? `${preview.inviter} invited you` : "You've been invited",
    `to ${where}`,
    preview.city ? `in ${preview.city}` : null,
    preview.role ? `as ${preview.role}` : null,
  ]
    .filter(Boolean)
    .join(" ");

  if (status === "signedIn") {
    return (
      <AuthShell title={`Join ${where}?`} intro={`${intro}.`}>
        {error ? (
          <AuthNotice tone="danger">
            <AppText variant="footnote" tone="danger">
              {error}
            </AppText>
          </AuthNotice>
        ) : null}
        <AuthButton label={`Join ${where}`} onPress={accept} busy={accepting} />
        <AuthLink label="Not now" onPress={() => router.replace("/")} />
      </AuthShell>
    );
  }

  return (
    <AuthShell title="You've been invited." intro={`${intro}.`}>
      <AuthButton
        label="Create an account"
        onPress={() => router.push(`/register?invite=${code}` as never)}
      />
      <AuthButton
        label="I already have an account"
        variant="secondary"
        onPress={() =>
          router.push(
            `/login?redirect=${encodeURIComponent(`/invite/${code}`)}` as never,
          )
        }
      />
    </AuthShell>
  );
}

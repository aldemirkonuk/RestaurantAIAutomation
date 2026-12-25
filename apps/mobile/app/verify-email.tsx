import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { AppText } from "@/components/ui/AppText";
import {
  AuthButton,
  AuthField,
  AuthLink,
  AuthNotice,
  AuthShell,
} from "@/components/auth/AuthShell";
import { haptic } from "@/design/haptics";
import { api } from "@/api/client";
import { requestThenAdopt, useSession } from "@/state/session";
import { readHouseAnswer } from "@/auth/houseChoice";
import { verifyCodeFromPaste, verifyTokenFromPaste } from "@/auth/deepLink";
import {
  authErrorMessage,
  routeAfterVerification,
  routeAfterVerificationFromHouses,
  statusOf,
} from "@/auth/outcomes";
import {
  fetchOnboardingProgress,
  resendVerification,
  verifyEmail,
  type VerificationMail,
} from "@/api/auth";

/** `resend-verification` is rate-limited to 1/min server-side. */
const RESEND_COOLDOWN_SECONDS = 60;

/** The server says whether the mail left; only "sent" may claim it did. */
const RESEND_NOTE: Record<VerificationMail, string> = {
  sent: "Sent. Use the newest email.",
  unconfirmed: "It may take a minute. Use the newest email.",
  not_sent: "We couldn't send it. Try again in a minute.",
};

/**
 * "Check your email", and the box that takes its code.
 *
 * The mail carries a six-digit code and a link. Typing the code is the way
 * that works on a phone: the link is a web URL and opens a browser, so it can
 * only be pasted here (Universal Links need a file on the web origin).
 *
 * The resend cooldown is mirrored locally rather than waiting for the 429.
 *
 * Onward routing mirrors `VerifyEmail.tsx:41-43` — Get Started, unless a menu
 * has already been imported, in which case straight to the dashboard.
 */
export default function VerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string; mail?: string }>();
  const user = useSession((s) => s.user);
  const status = useSession((s) => s.status);
  const refreshUser = useSession((s) => s.refreshUser);
  const signOut = useSession((s) => s.signOut);

  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mail, setMail] = useState<VerificationMail | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const autoAttempted = useRef(false);
  const moving = useRef(false);
  // The address is verified but the houses could not be read (ADR 0020: a
  // failed read says it failed); the link is spent, so "Try again" re-reads.
  const [housesUnread, setHousesUnread] = useState(false);

  const linkToken = verifyTokenFromPaste(params.token ?? "");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  // Where a verified person goes is decided from what the server says they
  // hold, not from the phone's copy of the person (see
  // `routeAfterVerificationFromHouses`).
  const goOn = useCallback(async () => {
    if (moving.current) return;
    moving.current = true;
    setHousesUnread(false);
    let read: ReturnType<typeof readHouseAnswer> = null;
    try {
      read = readHouseAnswer(await api("/auth/houses"));
    } catch {
      read = null;
    }
    if (!read) {
      moving.current = false;
      setHousesUnread(true);
      return;
    }
    const sessionHasHouse = Boolean(useSession.getState().user?.restaurantId);
    const route = routeAfterVerificationFromHouses(read, sessionHasHouse);
    if (route) {
      router.replace(route as never);
      return;
    }
    const progress = await fetchOnboardingProgress().catch(() => null);
    router.replace(routeAfterVerification(progress, true) as never);
  }, [router]);

  const redeem = useCallback(
    async (proof: { code: string } | { token: string }) => {
      setBusy(true);
      setError(null);
      try {
        // verify-email returns a fresh pair; adopting it is what turns an
        // unverified session into a usable one without a second sign-in. A
        // sign-out pressed while this was in flight wins: the pair is dropped
        // and nothing more happens here.
        const { outcome } = await requestThenAdopt(() => verifyEmail(proof));
        if (outcome === "superseded") return;
        if (outcome === "noTokens") await refreshUser();
        haptic.confirm();
        await goOn();
      } catch (e) {
        // ADR 0229 fork 12 (the founder, 2026-09-28, item 81, "Link needs
        // sign-in (Recommended)"): the link verifies only for someone signed
        // in to the account it was sent for (401 signed out, 403 another
        // account).
        setError(
          statusOf(e) === 401
            ? "Sign in to the account this email was sent to. We'll finish from there."
            : statusOf(e) === 403
              ? "This email was sent to a different account. Sign out, then sign in to that one."
              : statusOf(e) === 400 || statusOf(e) === 404
                ? "code" in proof
                  ? "That code is wrong or has expired. Use the newest email, or send a new one."
                  : "That link has expired or was already used. Send a new one."
                : authErrorMessage(e),
        );
        haptic.warn();
      } finally {
        setBusy(false);
      }
    },
    [refreshUser, goOn],
  );

  // A token on the URL is acted on once, without a tap: the user already
  // tapped — in their mail client.
  useEffect(() => {
    if (linkToken && !autoAttempted.current) {
      autoAttempted.current = true;
      void redeem({ token: linkToken });
    }
  }, [linkToken, redeem]);

  // Verified somewhere else, in the browser or on another phone: move on.
  const verifiedElsewhere =
    status === "signedIn" && user?.emailVerified === true && !busy;
  useEffect(() => {
    if (verifiedElsewhere) void goOn();
  }, [verifiedElsewhere, goOn]);

  const submitPasted = () => {
    const code = verifyCodeFromPaste(token);
    const link = code ? null : verifyTokenFromPaste(token);
    if (!code && !link) {
      setError("Type the 6 digits from the email, or paste its link.");
      return;
    }
    void redeem(code ? { code } : { token: link as string });
  };

  const resend = async () => {
    if (cooldown > 0 || busy) return;
    setMail(null);
    setError(null);
    try {
      const answer = await resendVerification();
      const next = answer.verificationMail ?? "unconfirmed";
      setMail(next);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      if (next === "not_sent") haptic.warn();
      else haptic.confirm();
    } catch (e) {
      if (statusOf(e) === 409) {
        // Already verified: read that back and move on.
        await refreshUser();
        void goOn();
        return;
      }
      if (statusOf(e) === 429) {
        setError("You can ask for one email a minute.");
        setCooldown(RESEND_COOLDOWN_SECONDS);
      } else {
        setError(authErrorMessage(e));
      }
      haptic.warn();
    }
  };

  return (
    <AuthShell
      title="Check your email."
      intro={
        params.mail === "not_sent" && mail === null
          ? "We couldn't send your code. Send it again below."
          : user?.email
            ? `Enter the 6-digit code we sent to ${user.email}.`
            : "Enter the 6-digit code from the email."
      }
    >
      <AuthField
        label="Code"
        value={token}
        onChangeText={(next) => {
          setToken(next);
          setError(null);
          const code = verifyCodeFromPaste(next);
          if (code && !busy) void redeem({ code });
        }}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        keyboardType="number-pad"
        placeholder="123456"
        hint="Or paste the link from the email."
        editable={!busy}
      />

      <AuthButton label="Verify" onPress={submitPasted} busy={busy} />

      {error ? (
        <AuthNotice tone="danger">
          <AppText variant="footnote" tone="danger">
            {error}
          </AppText>
        </AuthNotice>
      ) : null}

      {housesUnread ? (
        <AuthNotice tone="warning">
          <AppText variant="footnote">
            Your email is verified, but we couldn't load your restaurants.
          </AppText>
          <AuthLink
            label="Try again"
            onPress={() => void goOn()}
            align="left"
          />
        </AuthNotice>
      ) : null}

      {mail ? (
        <AuthNotice tone={mail === "sent" ? "success" : "warning"}>
          <AppText variant="footnote">{RESEND_NOTE[mail]}</AppText>
        </AuthNotice>
      ) : null}

      {/* Resending needs a token: the endpoint is guarded, and deliberately
          allows unverified sessions (auth.controller.ts:431). Signed out,
          there is nobody to resend for. */}
      {status === "signedIn" ? (
        <AuthButton
          label={
            cooldown > 0 ? `Send again in ${cooldown}s` : "Send a new code"
          }
          onPress={resend}
          disabled={cooldown > 0 || busy}
          variant="secondary"
        />
      ) : (
        <AppText variant="footnote" tone="tertiary" align="center">
          Sign in to have a new code sent.
        </AppText>
      )}

      {status === "signedIn" ? (
        <AuthLink
          label="Sign out"
          onPress={() => {
            void signOut();
            router.replace("/login");
          }}
        />
      ) : (
        <AuthLink
          label="Sign in"
          onPress={() =>
            router.replace(
              `/login?redirect=${encodeURIComponent(
                linkToken ? `/verify-email?token=${linkToken}` : "/verify-email",
              )}` as never,
            )
          }
        />
      )}
    </AuthShell>
  );
}

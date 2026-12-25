import React, { useEffect, useRef, useState } from "react";
import { TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import {
  AuthButton,
  AuthField,
  AuthLink,
  AuthNotice,
  AuthShell,
} from "@/components/auth/AuthShell";
import { color, radius, space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { requestThenAdopt } from "@/state/session";
import {
  emailError,
  nameError,
  normalizeEmail,
  passwordError,
  passwordStrength,
} from "@/auth/credentials";
import {
  inviteCodeError,
  isCompleteInviteCode,
  describeInviteRejection,
  normalizeInviteCode,
} from "@/auth/inviteCode";
import { inviteCodeFromPaste, safeRedirectTarget } from "@/auth/deepLink";
import { authErrorMessage } from "@/auth/outcomes";
import { clearPendingRoute, setPendingRoute } from "@/auth/pendingRoute";
import {
  checkEmailAvailable,
  fetchInvitePreview,
  joinViaInvite,
  registerAccount,
} from "@/api/auth";

type Path = "join" | "new";

/**
 * Create an account — the two paths `register.md` §1a describes.
 *
 * **Path A, "Join Your Team"**, is the one that earns this screen's place on a
 * phone. Line cooks and floor staff are invited by an owner and handed an
 * eight-character code; they are not sitting at a desk. Web can lean on the
 * invite URL, but on mobile the code is *typed*, which is why
 * `inviteCode.ts` exists and why the field validates against the exact charset
 * the server mints from.
 *
 * **Path B, "Open a Restaurant"**, creates the account only; the restaurant is
 * opened on `/open-house` once the address is verified (r104: verify, then
 * create), the order the web sign-up already follows.
 *
 * Deep links pre-route the path (`?invite=CODE`, `?type=join|new`, D-09), the
 * same three parameters web honours.
 */
export default function RegisterScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    invite?: string;
    type?: string;
    redirect?: string;
  }>();

  const presetCode = inviteCodeFromPaste(params.invite ?? "");
  const [path, setPath] = useState<Path>(
    presetCode || params.type === "join" ? "join" : params.type === "new" ? "new" : "join",
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shared identity fields.
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Record<string, string | null>>({});

  // Path A.
  const [code, setCode] = useState(presetCode ?? "");
  const [invitePreview, setInvitePreview] = useState<string | null>(null);

  const redirect = safeRedirectTarget(params.redirect);
  const nameField = useRef<TextInput>(null);
  const emailField = useRef<TextInput>(null);
  const passwordField = useRef<TextInput>(null);

  /**
   * Validate the code as it is typed (`register.md` §1a: "validated live as
   * you type"), but only once it is well-formed — a request per keystroke on a
   * partial code tells the user nothing and rate-limits them for the attempt
   * that would have.
   */
  useEffect(() => {
    const normalized = normalizeInviteCode(code);
    setInvitePreview(null);
    if (!isCompleteInviteCode(normalized)) return;

    let cancelled = false;
    fetchInvitePreview(normalized)
      .then((preview) => {
        if (cancelled) return;
        if (preview.valid) {
          const where = preview.restaurant ?? preview.organization ?? "the team";
          setInvitePreview(
            preview.role ? `${where}, as ${preview.role}` : where,
          );
          setIssues((prev) => ({ ...prev, code: null }));
        } else {
          setInvitePreview(null);
          setIssues((prev) => ({
            ...prev,
            code: describeInviteRejection(preview.reason),
          }));
        }
      })
      .catch(() => {
        // An unreachable server says nothing about the code. Leave it alone.
        if (!cancelled) setInvitePreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  /** "Live 'email already in use' check while typing" (`register.md` §1a). */
  useEffect(() => {
    const address_ = normalizeEmail(email);
    if (emailError(address_)) return;
    // An answer about an address that has since been edited is dropped.
    let cancelled = false;
    const timer = setTimeout(() => {
      checkEmailAvailable(address_)
        .then((result) => {
          if (cancelled || result.available) return;
          setIssues((prev) => ({
            ...prev,
            email: "That address already has an account. Sign in instead.",
          }));
        })
        .catch(() => {});
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [email]);

  const submit = async () => {
    if (busy) return;
    const address_ = normalizeEmail(email);
    const next: Record<string, string | null> = {
      name: nameError(name),
      email: emailError(address_),
      password: passwordError(password),
    };
    if (path === "join") {
      next.code = inviteCodeError(code);
    }
    setIssues(next);
    if (Object.values(next).some(Boolean)) return;

    setBusy(true);
    setError(null);
    try {
      // Path A lands on the dashboard, or wherever the user was headed; Path B
      // ends at email verification (`register.md` §1a). Left for the layout
      // rather than navigated to here — both fire on the same session
      // transition, and whichever ran second would win. See
      // `src/auth/pendingRoute.ts`. A sign-out or sign-in while the request was
      // in flight wins: the new pair is dropped (`requestThenAdopt`).
      const { outcome } = await requestThenAdopt(async () => {
        const tokens =
          path === "join"
            ? await joinViaInvite({
                code: normalizeInviteCode(code),
                name: name.trim(),
                email: address_,
                password,
              })
            : await registerAccount({
                name: name.trim(),
                email: address_,
                password,
              });
        // A join whose address is not proved yet is sent on to verify by the
        // layout, which reads that from the session itself.
        const unsent = tokens.verificationMail === "not_sent";
        setPendingRoute(
          path === "join" && !unsent
            ? (redirect ?? "/")
            : unsent
              ? "/verify-email?mail=not_sent"
              : "/verify-email",
        );
        return tokens;
      });
      if (outcome === "noTokens") throw new Error("No session was returned.");
      if (outcome === "superseded") {
        clearPendingRoute();
        return;
      }
      haptic.confirm();
    } catch (e) {
      clearPendingRoute();
      setError(authErrorMessage(e));
      haptic.warn();
    } finally {
      setBusy(false);
    }
  };

  const strength = password ? passwordStrength(password) : null;

  return (
    <AuthShell
      title={path === "join" ? "Join your team." : "Open a restaurant."}
      intro={
        path === "join"
          ? "Use the code from your invite."
          : "First your account, then the restaurant."
      }
    >
      <PathSwitch path={path} onChange={setPath} disabled={busy} />

      {path === "join" ? (
        <AuthField
          label="Invite code"
          next={nameField}
          value={code}
          onChangeText={(next) => {
            // Paste the whole link if that is what is on the clipboard.
            setCode(inviteCodeFromPaste(next) ?? next.toUpperCase());
            setIssues((prev) => ({ ...prev, code: null }));
          }}
          error={issues.code}
          hint={invitePreview ? `Invite to ${invitePreview}` : undefined}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="ABCD2345"
          // Room for a whole pasted invite link, not only its eight characters.
          maxLength={300}
          editable={!busy}
        />
      ) : null}

      <AuthField
        label="Your name"
        inputRef={nameField}
        next={emailField}
        value={name}
        onChangeText={(next) => {
          setName(next);
          setIssues((prev) => ({ ...prev, name: null }));
        }}
        error={issues.name}
        autoComplete="name"
        placeholder="Ada Lovelace"
        editable={!busy}
      />

      <AuthField
        label="Email"
        inputRef={emailField}
        next={passwordField}
        value={email}
        onChangeText={(next) => {
          setEmail(next);
          setIssues((prev) => ({ ...prev, email: null }));
        }}
        error={issues.email}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        placeholder="you@restaurant.com"
        editable={!busy}
      />

      <AuthField
        label="Password"
        inputRef={passwordField}
        returnKeyType="go"
        onSubmitEditing={submit}
        value={password}
        onChangeText={(next) => {
          setPassword(next);
          setIssues((prev) => ({ ...prev, password: null }));
        }}
        error={issues.password}
        hint={
          strength === "strong"
            ? "Strong."
            : strength === "fair"
              ? "Good enough. Longer is better."
              : "At least 8 characters."
        }
        secureTextEntry
        autoComplete="new-password"
        placeholder="••••••••"
        editable={!busy}
      />

      {error ? (
        <AuthNotice tone="danger">
          <AppText variant="footnote" tone="danger">
            {error}
          </AppText>
        </AuthNotice>
      ) : null}

      <View style={{ marginTop: space.sm }}>
        <AuthButton
          label={path === "join" ? "Join" : "Create account"}
          onPress={submit}
          busy={busy}
        />
      </View>

      <AuthLink
        label="I already have an account"
        onPress={() => router.replace("/login")}
      />
      <AuthLink label="Privacy" onPress={() => router.push("/privacy")} />
    </AuthShell>
  );
}

function PathSwitch({
  path,
  onChange,
  disabled,
}: {
  path: Path;
  onChange: (next: Path) => void;
  disabled?: boolean;
}) {
  const options: { value: Path; label: string }[] = [
    { value: "join", label: "Join a team" },
    { value: "new", label: "Open a restaurant" },
  ];
  return (
    <View
      style={{
        flexDirection: "row",
        backgroundColor: color.fill,
        borderRadius: radius.control,
        padding: space.xs,
        gap: space.xs,
      }}
    >
      {options.map((option) => {
        const active = option.value === path;
        return (
          <PressableScale
            key={option.value}
            onPress={() => !disabled && onChange(option.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={{
              flex: 1,
              minHeight: 44,
              justifyContent: "center",
              borderRadius: radius.control - 4,
              alignItems: "center",
              backgroundColor: active ? color.surface : "transparent",
            }}
          >
            <AppText
              variant="caption"
              tone={active ? "primary" : "tertiary"}
              numberOfLines={1}
            >
              {option.label}
            </AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

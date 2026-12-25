import {
  Inject,
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  InternalServerErrorException,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
  forwardRef,
} from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { MembersService } from "../restaurants/members.service";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { DatabaseService } from "../database/database.service";
import { TokenBlacklistService } from "./services/token-blacklist.service";
import { GmailService } from "../communications/gmail.service";
import {
  passwordChangedEmailTemplate,
  type PasskeyStillLive,
} from "../communications/email-templates/password-changed.template";
import { unprovenPasswordRemovedEmailTemplate } from "../communications/email-templates/unproven-password-removed.template";
import { teamInviteEmailTemplate } from "../communications/email-templates/team-invite.template";
import { WebsocketGateway } from "../websocket/websocket.gateway";
import {
  SESSION_ENDED,
  sessionIsCurrent,
  sessionVersionOf,
} from "./session-version";
import { cancelPendingInvitesFrom } from "./cancel-house-invites";
import {
  FamilyBinding,
  RefreshFamilies,
  familyIdOf,
  tokenLifetimes,
} from "./refresh-families";
import { endedBySomeoneElse, markMembershipLeft } from "./membership-ended";
import { LoginBackoff } from "./login-backoff";
import { newResetToken, hashResetToken } from "./reset-token";
import { logAuthFailure, AuthFailure } from "./auth-failure-log";
import * as bcrypt from "bcrypt";
import * as crypto from "crypto";
import axios from "axios";
import { RegisterRestaurantDto } from "./dto/register-restaurant.dto";
import { RegisterAccountDto } from "./dto/register-account.dto";
import { CreateFirstHouseDto } from "./dto/create-first-house.dto";
import { resolveSignUpTimezone } from "./sign-up-timezone";
import {
  houseWriteError,
  isSharedPlace,
  PlaceAlreadyAHouse,
  refuseHouseOpening,
  slugBase,
  type HouseRowAnswer,
} from "./house-opening";
import { JoinViaInviteDto } from "./dto/join-via-invite.dto";
import { InviteDto } from "./dto/invite.dto";
import { resolveJwtSecret, INSECURE_DEFAULT_JWT_SECRET } from "./jwt-secret";
import { devBypassEnvEnabled } from "./dev-bypass.util";
import { grantRefusal } from "./role-grant";
import {
  INVITE_EMAILS_PER_ADDRESS,
  INVITE_EMAILS_PER_HOUSE,
  INVITE_EMAILS_PER_SENDER,
  INVITE_EMAIL_WINDOW_MS,
  hashInviteEmailSecret,
  holdsUnprovenPassword,
  inviteVerifiesAddress,
  membershipIsHeld,
  newInviteEmailSecret,
  unprovenPasswordHasLapsed,
} from "./unproven-address";
import {
  CODE_REFUSAL,
  CODE_SPENT,
  DAILY_LOCK,
  SignInCodesService,
  normalizeEmail,
} from "../passkeys/sign-in-codes.service";
import {
  VERIFY_EMAIL_SUBJECT,
  verifyEmailTemplate,
} from "../communications/email-templates/verify-email.template";
import { isFreshSignIn, STEP_UP_REQUIRED } from "../passkeys/passkeys.service";
import {
  ORG_ROW_INSERT_ONLY,
  orgRoleForHouseGrant,
} from "../organizations/org-role";
import { roleInHouse, tokenHouse } from "./house-role";
import { canonicalOrigin } from "../communications/email-templates/template-config";
import { stopCalendarLinksOnLeaving } from "../calendar/stop-links-on-leaving";
import {
  HOUSE_ACCESS_ENDED,
  hintFor,
  parseLastHouseHints,
  signInHouse,
} from "./house-choice";
import {
  IDENTITY_PROVIDERS,
  IdentityProviderDescriptor,
  IdentityProviderId,
  defaultSignInMethods,
  getIdentityProvider,
  isKnownIdentityProviderId,
  sortForDisplay,
} from "./identity-providers";
import {
  MicrosoftIdTokenVerifier,
  resolveMicrosoftOidcConfig,
} from "./microsoft-id-token";

/**
 * What `POST /auth/sign-in-methods` answers: the ways this identity can
 * actually get in, sourced from facts rather than inference.
 */
export interface SignInMethodsResult {
  /** The address as resolved (trimmed, lower-cased). */
  email: string;
  /** Methods usable right now. Empty means exactly that — see `noSignInMethod`. */
  methods: IdentityProviderDescriptor[];
  /**
   * Providers genuinely linked to *this identity* that it cannot use here —
   * a Microsoft-linked account, say, while Microsoft has no button. Each
   * carries its `disabledReason`. Usually empty; when it is not, the page must
   * say so rather than quietly showing a shorter list, because "a method
   * silently missing" is how the fabricated Google message looked plausible.
   */
  unavailable: IdentityProviderDescriptor[];
  /**
   * The whole registry, every provider this product declares, usable or not.
   * Not rendered by default — two permanent "coming soon" rows on every sign-in
   * is noise, not honesty. It ships so that turning them on is a one-line flag
   * in the page rather than a new endpoint field.
   */
  declared: IdentityProviderDescriptor[];
  /**
   * True only when the address resolves to a real account that has no password
   * and no linked provider — the `aldemirkonuk@hotmail.com` case. Never true
   * for an address we do not recognise: claiming "this account has none" about
   * an account that does not exist would be its own fabrication.
   */
  noSignInMethod: boolean;
}

export interface JwtPayload {
  sub: string; // user_id
  email: string;
  /**
   * The role in `restaurantId` at issue time, or null when the token names no
   * house. A snapshot for readers outside this gateway; `JwtStrategy.validate`
   * never reads it (ADR 0164: `users.role` and this claim decide nothing).
   */
  role: "owner" | "manager" | "staff" | null;
  /**
   * The house this session is in, or null/absent for a session in no house
   * (someone with no membership, or with several who has not chosen yet).
   * Minted only for a house with an active membership row (ADR 0164).
   */
  restaurantId?: string | null;
  /**
   * Signed into every token by `generateTokens`, but was never declared here
   * and never read back out — see OD-79. Consumers should prefer the database
   * column; this is a snapshot from issue time.
   */
  emailVerified?: boolean;
  /**
   * Present ONLY on a token minted by `devBypassLogin`, and never signed as
   * `false` — a normal session omits the key entirely, so "absent" and "not a
   * dev session" are the same fact rather than two states a reader could
   * confuse. It is a marker, not a permission: every reader re-checks
   * `devBypassEnvEnabled()` at read time, so the claim does nothing on a
   * production server even though the signature is valid there.
   */
  devBypass?: boolean;
  /**
   * When this session last proved who it is, in seconds since the epoch (the
   * OIDC `auth_time` claim; ADR 0229, founder 2026-09-25 item 29). Stamped
   * ONLY by an interactive sign-in -- password, Google, Microsoft, passkey,
   * emailed code, or the sign-up that just typed a password -- and carried
   * unchanged by refresh and by a house switch, so a seven-day refresh chain
   * never looks like a fresh sign-in. Absent means "not recent": adding a
   * passkey then needs an emailed code.
   */
  auth_time?: number;
  /**
   * The session version this token was minted under (ADR 0225). Every token
   * `generateTokens` signs carries it; a token below the person's current
   * `users.session_version` belongs to a session a password reset or change
   * signed out, and is refused. Absent on tokens minted before ADR 0225, which
   * read as version 0. See `session-version.ts`.
   */
  sv?: number;
  /**
   * The refresh family (one signed-in session) this pair belongs to, on both
   * tokens; `jti` is on the refresh token only, and is good for one use
   * (ADR 0406, `refresh-families.ts`). Absent on tokens signed before it.
   */
  fid?: string;
  jti?: string;
  iat?: number;
  exp?: number;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /**
   * The house the pair names, or null. Every minter goes through
   * `generateTokens`, which names a house only where the person holds an active
   * membership row (ADR 0164, "Membership only").
   */
  restaurantId: string | null;
}

/**
 * A membership waiting for the person to accept it (ADR 0229 fork 13): the
 * house as the chooser shows it, plus the role it would grant, in the words
 * `roleWord` allows.
 */
export interface HeldMembership {
  /** The held `user_restaurant_access` row, which the accept route names. */
  membershipId: string;
  id: string;
  name: string;
  city: string | null;
  role: "owner" | "manager" | "staff" | null;
}

/** Only the three known roles are ever printed; anything else is none. */
function roleWord(role: unknown): HeldMembership["role"] {
  return role === "owner" || role === "manager" || role === "staff"
    ? role
    : null;
}

/** One of the person's houses, as the chooser shows it: no role, no numbers. */
export interface HouseSummary {
  id: string;
  name: string;
  city: string | null;
}

/**
 * What a sign-in answers (ADR 0164). When `chooseHouse` is present the person
 * has two or more houses and none was used on this device within the return
 * window; the pair names no house, and the client asks them which, then calls
 * `POST /auth/switch-restaurant`.
 */
export interface SignInResult extends TokenPair {
  chooseHouse?: { houses: HouseSummary[] };
}

/**
 * What a refresh answers. `houseAccessEnded` names the house the old token
 * named when the person is no longer a member of it: the new pair names no
 * house, and the client shows the chooser with one sentence (ADR 0164, R5).
 */
/**
 * What happened to the mail of a freshly minted invite (ADR 0229 fork 9,
 * item 77): `sent`; `not_sent` (the mailer or a count read failed);
 * `rate_limited` (the house is past `INVITE_EMAILS_PER_HOUSE`);
 * `rate_limited_sender` (the minting person is past
 * `INVITE_EMAILS_PER_SENDER` across their houses) and `rate_limited_address`
 * (the address is past `INVITE_EMAILS_PER_ADDRESS` across all houses) -- fork
 * 11, item 83, "Per address + per sender"; `no_address` (the invite named
 * none). Only `sent` can lead to a verified join. Every refused outcome is
 * returned to the minter, so they are told the invite was made and not
 * mailed.
 */
/**
 * Whether the verification mail left (onboarding OB-3; proposal §5 I15, "A
 * failed send is said to the person"). 'sent' only when `sendEmail` said
 * success; a refused send, an unstored link or a throw is 'not_sent'. A send
 * still unanswered after `VERIFICATION_SEND_BOUND_MS` is 'unconfirmed' (OB-6):
 * it may still leave, so it is never called 'not_sent', and never 'sent'.
 * It is not a delivery receipt: 'sent' means the provider took it.
 */
export type VerificationMail = "sent" | "not_sent" | "unconfirmed";

/**
 * How long sign-up and resend wait on the mailer before answering
 * 'unconfirmed' (onboarding OB-6). `GmailService` bounds only its OAuth token
 * fetch; its `messages.send` has no bound, so a hung Gmail call held "Create
 * account" open forever. 8 s is the session's call under the 2026-11-07
 * /goal and is NOT measured against production Gmail.
 */
export const VERIFICATION_SEND_BOUND_MS = 8_000;

/**
 * What a resend answers: the same `verificationMail` sign-up answers, read
 * from the same `queueEmailVerification` (round 2 B-5, round 6 #789: until
 * this, a resend said `{ sent: true }` whatever the mailer said). `sent` is
 * kept for the clients that read it, and is now true only when the mail left.
 */
export interface VerificationResend {
  sent: boolean;
  verificationMail: VerificationMail;
}

/** What a resend for an already-verified address answers (409, ALREADY_VERIFIED). */
export const ALREADY_VERIFIED_SENTENCE = "This address is already verified.";

function resendAnswer(verificationMail: VerificationMail): VerificationResend {
  return { sent: verificationMail === "sent", verificationMail };
}

/**
 * A verify_email code's refusal, with a `code` the page words it by (OB-6:
 * words come from status and code, never the prose). `SignInCodesService`
 * gives a wrong code and a spent one the same 400 with different sentences,
 * so they are told apart here by the service's own constants. A wrong code
 * and an expired one share one refusal on purpose (`CODE_REFUSAL`), so they
 * share one code. Anything else passes through unchanged.
 */
function codedCodeRefusal(err: unknown): unknown {
  if (!(err instanceof HttpException)) return err;
  const status = err.getStatus();
  if (status === HttpStatus.BAD_REQUEST && err.message === CODE_SPENT) {
    return new BadRequestException({ message: CODE_SPENT, code: "CODE_SPENT" });
  }
  if (status === HttpStatus.BAD_REQUEST && err.message === CODE_REFUSAL) {
    return new BadRequestException({
      message: CODE_REFUSAL,
      code: "CODE_REFUSED",
    });
  }
  if (status === HttpStatus.TOO_MANY_REQUESTS && err.message === DAILY_LOCK) {
    return new HttpException(
      { message: DAILY_LOCK, code: "CODE_LOCKED_FOR_THE_DAY" },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  return err;
}

export type InvitationEmailOutcome =
  | "sent"
  | "not_sent"
  | "rate_limited"
  | "rate_limited_sender"
  | "rate_limited_address"
  | "no_address";

export interface RefreshResult extends TokenPair {
  houseAccessEnded?: { restaurantId: string };
}

export interface LoginCredentials {
  email: string;
  password: string;
  /**
   * What this device remembers about the houses it last used, per person:
   * `[{ userId, houseId, usedAt }]`. A hint only; see `house-choice.ts`.
   */
  lastHouses?: unknown;
  /** A known-device token from an earlier login (rate limit only; never a session). */
  signInDevice?: string;
}

/**
 * The mailer's own one-minute wait between two resends, said as a 429 whose
 * body carries the seconds left (`retryAfter`, as the rate-limit guard does),
 * so the web page can count down from it without reading a header a
 * cross-origin page may not see (r105 onboarding review).
 */
function resendWait(secondsLeft: number): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message: "Please wait 1 minute before resending",
      retryAfter: Math.max(1, Math.ceil(secondsLeft)),
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/** "Google", "Google and Microsoft", "Google, Microsoft and Apple". */
/** The `auth_time` of a sign-in happening now, in seconds (ADR 0229). */
export function signedInNow(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 1000);
}

function formatList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The ONE sentence an OAuth sign-in gets when it does not resolve to an account
 * it is allowed to use.
 *
 * It is deliberately the same for "no account uses that address" and for "that
 * account does not use this provider". `POST /auth/oauth/{provider}` is
 * `@Public()`, so anyone on the internet can call it with any address; two
 * different sentences would turn it into an address oracle that answers
 * "someone here uses that address" to a stranger holding a token for their own
 * account. ADR 0024 made the enumeration on `sign-in-methods` deliberate,
 * narrow and rate-limited; this route was never part of that grant.
 *
 * It also names no brand, so it survives the WineOps -> Mudavym rename that the
 * string it replaces ("No WineOps account uses that address...") was filed
 * under in `.planning/06-pages/login.md` section 7.
 */
function oauthSignInRefused(provider: IdentityProviderId): string {
  const label = getIdentityProvider(provider)?.label ?? provider;
  return `We could not sign you in with ${label}. If you already have an account, sign in another way and link ${label} from your profile first.`;
}

/**
 * What a FAILED READ of the link table says. Distinct from the refusal above on
 * purpose: "we could not check" is not "you are not linked", and collapsing the
 * two is precisely the absence-reported-as-health fault this repo tracks.
 * supabase-js RESOLVES `{ data, error }` rather than throwing, so without this
 * branch an unreachable table reads as an empty link list, which reads as "not
 * linked" — an answer, produced by a question that was never answered.
 */
const LINK_CHECK_UNAVAILABLE =
  "We could not check your sign-in methods just now. Please try again.";

/**
 * A bcrypt hash of a random string nobody holds, at the cost `SALT_ROUNDS`
 * uses. An unknown email is compared against it so the refusal takes as long as
 * a wrong password does (AC-14); it matches no password.
 */
const UNKNOWN_USER_HASH =
  "$2b$10$PbyocaViNosiyVlWCC3ts.cT63yCszPkN5M9Hsfima3BHHT2RhPlG";

/** What `login` may know about the request it serves (never the body). */
export interface LoginContext {
  /** The client address (`clientAddress(req)`). */
  ip?: string | null;
  /** The device id of a valid sign-in-device token for this account, if any. */
  deviceId?: string | null;
}

/** What a person is told when the password could not be saved or the link closed; the database's own words stay in the log. */
const PASSWORD_FAULT =
  "Could not save the new password right now. Please try again.";

/**
 * What a reset is told when the new password IS saved (and this link spent) but
 * the user's other pending reset links could not be closed. Not PASSWORD_FAULT:
 * that would say the password was not saved, and a retry of this link is now
 * refused as already used.
 */
const RESET_LINKS_FAULT =
  "Your new password is saved, but older reset links could not be closed just now. Sign in with the new password.";

/** One line's answer from `POST /auth/invite/batch` (onboarding-r113-g2). */
export type InviteBatchOutcome =
  | {
      line: number;
      email: string | null;
      status: "invited";
      code: string;
      inviteUrl: string;
      expiresAt: string;
      invitationEmail: unknown;
    }
  | { line: number; email: string | null; status: "duplicate"; sameAsLine: number }
  | { line: number; email: string | null; status: "already_member" }
  | { line: number; email: string | null; status: "refused" | "failed"; reason: string };

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly SALT_ROUNDS = 10;
  /** Progressive backoff on password sign-in, per account and source (AC-02). */
  private readonly loginBackoff = new LoginBackoff();
  private readonly jwtSecret: string;
  private readonly jwtRefreshSecret: string;

  /**
   * Verifies Microsoft ID tokens against Microsoft's published JWKS.
   *
   * A plain field rather than a constructor parameter: every existing spec
   * builds `new AuthService(...)` with five arguments, and a sixth injected
   * dependency would rewrite all of them for no gain. Tests that need a stub
   * key set replace this field with a verifier over a stub fetcher.
   */
  private microsoftIdTokens = new MicrosoftIdTokenVerifier();

  /**
   * Closes a person's open sockets whose session a password reset or change
   * just signed out (ADR 0225, `endStaleSessions`), and evicts a person's
   * open sockets from a house's live room the moment `leaveRestaurant` ends
   * their membership there (44.1r's websocket sibling, `evictFromHouse`).
   * Property injection, not a constructor parameter, for the same reason as
   * `microsoftIdTokens` above: every existing spec builds
   * `new AuthService(...)` with five positional arguments, and Nest still
   * wires this one when the app boots through its own container. Left
   * `undefined` by a spec that constructs directly, so both calls are always
   * made through `?.` — a socket either one misses (another gateway
   * instance, or a spec) still cannot reconnect: the handshake checks the
   * session version and the house membership too.
   */
  @Optional()
  @Inject(forwardRef(() => WebsocketGateway))
  private websocketGateway?: WebsocketGateway;

  /**
   * How `leaveRestaurant` reaches THE removal (ADR 0242, OD-204):
   * `MembersService.removeMember`, which hands a rostered person to
   * `TeamService.removeFromHouse`. Looked up at call time, not injected,
   * because `RestaurantsModule` imports `AuthModule` — an import the other way
   * would be a module ring — and property-injected for the same reason as
   * `websocketGateway` above. Without it a leave REFUSES; it never falls back
   * to the old access-only leave that kept the person's shifts.
   */
  @Optional()
  @Inject(ModuleRef)
  private moduleRef?: ModuleRef;

  /**
   * The verification mail's six-digit code (onboarding OB-3; founder /goal
   * 2026-11-07, proposal §4 F3). Built here from the two dependencies this
   * service already holds rather than injected: `SignInCodesService` lives in
   * `PasskeysModule`, which imports `AuthModule`, so injecting it would be a
   * module ring, and a constructor parameter would rewrite every spec that
   * builds `new AuthService(...)` with five arguments. It keeps nothing
   * between calls but its derived key, so a second instance is the same
   * service. Specs may set `verifyCodesService` to share a clock.
   */
  private verifyCodesService?: SignInCodesService;
  private get verifyCodes(): SignInCodesService {
    return (this.verifyCodesService ??= new SignInCodesService(
      this.databaseService,
      this.gmailService,
    ));
  }

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly tokenBlacklistService: TokenBlacklistService,
    private readonly gmailService: GmailService,
  ) {
    this.jwtSecret = resolveJwtSecret(
      this.configService.get<string>("JWT_SECRET"),
    );
    this.jwtRefreshSecret =
      this.configService.get<string>("JWT_REFRESH_SECRET") ||
      this.jwtSecret + "-refresh";

    if (this.jwtSecret === INSECURE_DEFAULT_JWT_SECRET) {
      this.logger.warn(
        "Using default JWT_SECRET — set a proper secret in production!",
      );
    }
    if (!this.configService.get<string>("JWT_REFRESH_SECRET")) {
      this.logger.warn(
        "JWT_REFRESH_SECRET not set — deriving from JWT_SECRET. Set a separate secret in production!",
      );
    }
  }

  /**
   * Validate user credentials
   */
  async validateUser(
    email: string,
    password: string,
    ctx: LoginContext = {},
  ): Promise<any> {
    const refuse = (reason: string) =>
      this.recordAuthFailure({ route: "login", reason, ip: ctx.ip, email });

    // A body that is not two strings is a refusal, not a crash in bcrypt.
    if (typeof email !== "string" || typeof password !== "string") {
      refuse("malformed");
      throw new UnauthorizedException("Invalid credentials");
    }

    const { data: user, error } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("email", email)
      .single();

    if (error || !user) {
      // Pay for a compare anyway, so an unknown address does not answer
      // measurably faster than a wrong password (AC-14, F-06).
      await bcrypt.compare(password, UNKNOWN_USER_HASH);
      refuse("unknown_email");
      throw new UnauthorizedException("Invalid credentials");
    }

    if (!user.password_hash) {
      // Say what is TRUE about this account, or say nothing about it.
      //
      // This used to read `user.oauth_provider === "microsoft" ? "microsoft"
      // : "google"`, i.e. "assume Google unless told otherwise". In production
      // on 2026-08-26 that assumption was wrong for every account it fired on:
      // all four password-less users had `oauth_provider` NULL and zero rows
      // in `user_oauth_accounts`, so all four were told "This account uses
      // Google sign-in" — a guess dressed as a fact, pointing at a flow that
      // could never work for them. ADR 0020 forbids exactly that; ADR 0024
      // replaces it with the two honest answers below.
      //
      // `oauth_provider` is not the source of truth here and never was: it is
      // NULL for 9 of 10 production users, including the one user who does
      // have a linked Google account with a row in user_oauth_accounts.
      // `resolveLinkedProviderIds` reads the rows and treats the column only
      // as a legacy hint.
      const linked = await this.resolveLinkedProviderIds(user.user_id);

      if (linked.length === 0) {
        refuse("no_signin_method");
        throw new UnauthorizedException({
          message:
            'This account doesn\'t have a sign-in method set up yet. Use "Forgot password?" below to set a password.',
          code: "NO_SIGNIN_METHOD",
        });
      }

      const descriptors = sortForDisplay(
        linked
          .map((id) => getIdentityProvider(id))
          .filter((p): p is IdentityProviderDescriptor => !!p),
      );
      const labels = descriptors.map((p) => p.label);
      const usable = descriptors.filter((p) => p.enabled);

      refuse("oauth_only");
      throw new UnauthorizedException({
        message:
          usable.length > 0
            ? `This account signs in with ${formatList(labels)}. Use the ${formatList(
                usable.map((p) => `"Sign in with ${p.label}"`),
              )} button below.`
            : `This account signs in with ${formatList(
                labels,
              )}, which isn't available on this page yet. Use "Forgot password?" below to set a password instead.`,
        code: "OAUTH_ONLY",
        // Plural is the real shape — an account can have several linked
        // providers, and getLinkedProviders has always been able to return
        // two. `provider` stays alongside it so the existing web client
        // (AuthContext's LoginError, Login.tsx's redirect) keeps working
        // unchanged; it is the first *usable* provider, falling back to the
        // first linked one.
        providers: linked,
        provider: usable[0]?.id ?? linked[0],
      });
    }

    // Verify password. F-05: a refusal from this block is logged on its way
    // out (the catch), so the block itself stays exactly as ADR 0229 fork 8
    // wrote it.
    try {
      const isPasswordValid = await bcrypt.compare(password, user.password_hash);
      // ADR 0229 fork 8 (the founder, 2026-09-27, item 73, "Expire the
      // password, 7 days (Recommended)"): an account still unverified more than
      // seven days after registration keeps its row, but its unproven password
      // no longer signs in. The compare above runs first either way, and the
      // refusal is the wrong-password refusal word for word, so neither the
      // answer nor its timing says the account exists or is unverified. The
      // emailed code still signs in, and fork 6 then removes this password.
      if (!isPasswordValid || unprovenPasswordHasLapsed(user, Date.now())) {
        throw new UnauthorizedException("Invalid credentials");
      }
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        // A lapsed password refuses every try, right or wrong; that is the
        // reason recorded for it.
        refuse(
          unprovenPasswordHasLapsed(user, Date.now())
            ? "password_lapsed"
            : "bad_password",
        );
      }
      throw err;
    }

    // Don't return password
    const { password_hash, ...result } = user;
    return result;
  }

  /**
   * One structured `auth_failed` line (F-05): route, reason, address, and an
   * HMAC fingerprint of the email. Never the email, a password or a token.
   */
  private recordAuthFailure(failure: AuthFailure): void {
    logAuthFailure(this.logger, failure, this.jwtSecret);
  }

  /**
   * Login with email/password.
   *
   * Progressive backoff per account AND source (AC-02 / P-04, see
   * `LoginBackoff` for exactly what holds): after a few misses for one email
   * from one source (a known device, else the client address), that source's
   * next attempt for that email is refused with a 429 and the seconds to
   * wait, BEFORE the password is looked at. Another source, the owner's own
   * device or address, is not made to wait by those misses. A wait runs at
   * most a minute and clears on that source's first correct password. An
   * email with no account is treated the same, so the wait cannot tell the two
   * apart.
   */
  async login(
    credentials: LoginCredentials,
    ctx: LoginContext = {},
  ): Promise<SignInResult> {
    const user = await this.passwordCheckWithBackoff(
      credentials?.email,
      credentials?.password,
      ctx,
    );

    this.logger.log(`User logged in: ${user.user_id}`);

    return this.signIn(user, false, credentials.lastHouses, signedInNow());
  }

  /**
   * `validateUser` behind the backoff (`LoginBackoff`), for every door that
   * checks a password: POST /auth/login and POST /auth/register/restaurant.
   * Without the second, a guesser held to a wait on sign-in could carry on at
   * the house-opening door, which checks the same password.
   */
  private async passwordCheckWithBackoff(
    email: string,
    password: string,
    ctx: LoginContext,
  ): Promise<any> {
    const key = LoginBackoff.key(email, {
      deviceId: ctx.deviceId,
      ip: ctx.ip,
    });
    const wait = key ? this.loginBackoff.retryAfterSeconds(key) : 0;
    if (wait > 0) {
      this.recordAuthFailure({
        route: "login",
        reason: "backoff",
        ip: ctx.ip,
        email,
      });
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Too many sign-in attempts. Try again in ${wait} seconds.`,
          retryAfter: wait,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      const user = await this.validateUser(email, password, ctx);
      if (key) this.loginBackoff.recordSuccess(key);
      return user;
    } catch (err) {
      // Only a refusal counts. A failed read (503) says nothing about the guess.
      if (key && err instanceof UnauthorizedException) {
        this.loginBackoff.recordFailure(key);
      }
      throw err;
    }
  }

  /**
   * The house a sign-in lands in, and the pair for it (ADR 0164, R1): no
   * membership, no house; one, that house; two or more, the house this device
   * used last if it did so within the return window, otherwise the person
   * chooses. Every sign-in door (password, Google, Microsoft, dev bypass) comes
   * through here, so they cannot disagree.
   *
   * `authTime` is the `auth_time` claim (ADR 0229): every caller here is an
   * interactive sign-in, so it always passes `signedInNow()`.
   */
  private async signIn(
    user: any,
    devBypass: boolean,
    lastHouses: unknown,
    authTime: number | null = null,
  ): Promise<SignInResult> {
    const houses = await this.memberHouses(user.user_id);
    const pick = signInHouse(
      houses.map((h) => h.id),
      hintFor(parseLastHouseHints(lastHouses), user.user_id),
      Date.now(),
    );
    const tokens = await this.generateTokens(
      user,
      devBypass,
      pick.house,
      authTime,
    );
    return pick.choose ? { ...tokens, chooseHouse: { houses } } : tokens;
  }

  /**
   * The houses this person is a member of: an active `user_restaurant_access`
   * row each, and nothing else (ADR 0164, "Membership only"). Sorted by name so
   * the list does not shuffle between visits. A failed read is a 503, never an
   * empty list: "you have no houses" is a claim, and a read that failed cannot
   * make it.
   */
  async memberHouses(userId: string): Promise<HouseSummary[]> {
    const { data: rows, error } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .select("restaurant_id")
      .eq("user_id", userId)
      .eq("is_active", true);
    if (error) {
      this.logger.error(
        `memberHouses could not read the houses of ${userId}: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not read your houses. Nothing was done; try again.",
      );
    }

    const ids = [
      ...new Set(
        (rows ?? [])
          .map((r: { restaurant_id?: string | null }) => r.restaurant_id)
          .filter((id: unknown): id is string => typeof id === "string"),
      ),
    ];
    if (ids.length === 0) return [];

    const { data: restaurants, error: restaurantsError } =
      await this.databaseService.supabase
        .from("restaurants")
        .select("id, name, city")
        .in("id", ids);
    if (restaurantsError) {
      this.logger.error(
        `memberHouses could not read the names of ${userId}'s houses: ${restaurantsError.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not read your houses. Nothing was done; try again.",
      );
    }

    return (restaurants ?? [])
      .filter((r: { id?: string }) => typeof r.id === "string")
      .map((r: { id: string; name?: string | null; city?: string | null }) => ({
        id: r.id,
        name: r.name ?? "",
        city: r.city ?? null,
      }))
      .sort((a: HouseSummary, b: HouseSummary) => a.name.localeCompare(b.name));
  }

  /**
   * Whether someone else ended a membership of this person's: a row in
   * `house_memberships_ended` (a trigger writes one whenever an active
   * `user_restaurant_access` row is deleted or deactivated, migration
   * 20260926120000) that `endedBySomeoneElse` does not read as self-ended.
   * This is what tells a person removed from a house apart from an account
   * that never had one, or that ended its own (ADR 0164, brackets 2026-09-25;
   * the founder, round 4, item 16, and round 5, item 26: "Owner deletes own
   * only house -> /get-started (only people removed by someone else see
   * /no-access)"). With no house, the first sees `/no-access`; the others go
   * straight to `/get-started`.
   *
   * A failed read is a 503, like `memberHouses`: "not removed" is a claim,
   * and a read that failed cannot make it — reading it as `false` would send
   * a removed person to open a restaurant.
   */
  async hasEndedMembership(userId: string): Promise<boolean> {
    const { data, error } = await this.databaseService.supabase
      .from("house_memberships_ended")
      .select("restaurant_id, end_reason, ended_role")
      .eq("user_id", userId);
    if (error) {
      this.logger.error(
        `hasEndedMembership could not read ${userId}'s ended memberships: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not read your houses. Nothing was done; try again.",
      );
    }
    return (data ?? []).some(endedBySomeoneElse);
  }

  /**
   * Mint a real session for DEV_AUTH_BYPASS_EMAIL, skipping password
   * verification entirely.
   *
   * Every caller-side gate (env, localhost, shared-secret header) is checked
   * by the controller before this runs — see dev-bypass.util.ts — so this
   * method only has to answer "does that account exist?" But it re-checks the
   * env flag itself too, on the theory that a private service method should
   * never trust that its only caller checked first; a future second caller of
   * `devBypassLogin()` must not accidentally inherit this endpoint's power
   * without also inheriting its gate.
   *
   * Deliberately reuses `generateTokens` rather than building a token by
   * hand: the result is indistinguishable from a real login on the wire, so
   * every other endpoint — refresh, /me, /me/role, tenant scoping — needs no
   * bypass-awareness of its own.
   */
  async devBypassLogin(lastHouses?: unknown): Promise<SignInResult> {
    if (
      process.env.NODE_ENV === "production" ||
      process.env.DEV_AUTH_BYPASS !== "true"
    ) {
      throw new UnauthorizedException("Dev auth bypass is not enabled");
    }
    const email = process.env.DEV_AUTH_BYPASS_EMAIL;
    if (!email) {
      throw new UnauthorizedException("DEV_AUTH_BYPASS_EMAIL is not set");
    }

    const { data: user, error } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("email", email)
      .maybeSingle();

    if (error || !user) {
      throw new UnauthorizedException(
        `Dev auth bypass: no user found for ${email}`,
      );
    }

    this.logger.warn(
      `DEV_AUTH_BYPASS active — issuing a real session for ${email} (localhost only).`,
    );
    // `true` here signs `emailVerified: true` and a `devBypass: true` marker.
    // Without it the session is unusable for its one purpose: the bypass
    // account's `users.email_verified` is false, and ProtectedRoute
    // (apps/web/src/components/ProtectedRoute.tsx:42) sends every route to
    // /verify-email on that. Changing the row instead would edit real data to
    // work around a dev tool, and would follow the account into production.
    return this.signIn(user, true, lastHouses, signedInNow());
  }

  /**
   * Login with Google OAuth
   */
  async loginWithGoogle(
    googleToken: string,
    lastHouses?: unknown,
  ): Promise<SignInResult> {
    // Verify Google token
    const googleUser = await this.verifyGoogleToken(googleToken);

    const user = await this.findOrCreateOAuthUser({
      provider: "google",
      providerId: googleUser.sub,
      email: googleUser.email,
      name: googleUser.name,
    });

    this.logger.log(`Google OAuth login: ${user.email}`);

    return this.signIn(user, false, lastHouses, signedInNow());
  }

  /**
   * Login with Microsoft OAuth
   */
  async loginWithMicrosoft(
    microsoftToken: string,
    lastHouses?: unknown,
  ): Promise<SignInResult> {
    // Verify Microsoft token
    const microsoftUser = await this.verifyMicrosoftToken(microsoftToken);

    const user = await this.findOrCreateOAuthUser({
      provider: "microsoft",
      providerId: microsoftUser.oid,
      email: microsoftUser.email,
      name: microsoftUser.name,
    });

    this.logger.log(`Microsoft OAuth login: ${user.email}`);

    return this.signIn(user, false, lastHouses, signedInNow());
  }

  /**
   * The refresh route's way in (R11-07): a refresh token its holder signed out
   * with mints nothing, then the usual checks run. Kept apart from
   * refreshAccessToken, whose body ADR 0164's claim pins word for word; the
   * controller calls only this, and a claim keeps it the one caller.
   */
  async refreshSession(refreshToken: string): Promise<RefreshResult> {
    if (
      typeof refreshToken === "string" &&
      (await this.tokenBlacklistService.isBlacklisted(refreshToken))
    ) {
      throw new UnauthorizedException({
        message: "This session was signed out. Sign in again.",
        code: SESSION_ENDED,
      });
    }
    return this.refreshAccessToken(refreshToken);
  }

  /**
   * Refresh a session, re-checking membership (ADR 0164, "Membership only";
   * v3.0-TECH-DEBT 44.1r).
   *
   * The new pair names the house the old one named, and only if the person is
   * still an active member there: `generateTokens` checks. If they are not,
   * they are signed out of THAT house, not out of Mudavym: the pair names no
   * house and `houseAccessEnded` says which one ended, so the client can show
   * the chooser with one sentence (R5). It never moves them to another house on
   * its own, even when exactly one is left: the next order or count would land
   * in a house they did not pick.
   *
   * Until 2026-09-18 this carried `payload.restaurantId ?? users.restaurant_id`
   * forward with no check, so a person removed from a house kept minting tokens
   * for it for as long as they kept refreshing (44.1r), and a token naming no
   * house was given the `users` row's.
   *
   * Only a bad or expired refresh token is a 401. A read that failed is a 503:
   * it says nothing about who the person is, and signing them out for it would
   * turn "the database blinked" into "you are not a member" (code map finding 2).
   */
  async refreshAccessToken(refreshToken: string): Promise<RefreshResult> {
    let payload: JwtPayload;
    try {
      payload = this.jwtService.verify(refreshToken, {
        secret: this.jwtRefreshSecret,
      });
    } catch {
      throw new UnauthorizedException("Invalid refresh token");
    }

    const { data: user, error: userError } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("user_id", payload.sub)
      .maybeSingle();

    if (userError) {
      this.logger.error(
        `refreshAccessToken could not read ${payload.sub}: ${userError.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not refresh your session right now. Nothing was done; try again.",
      );
    }
    if (!user) {
      throw new UnauthorizedException("User not found");
    }

    // ADR 0225: a refresh token from a session a password reset or change
    // signed out mints nothing. Refused here, before any token is signed.
    if (!sessionIsCurrent(payload, user)) {
      throw new UnauthorizedException({
        message: "This session was signed out. Sign in again.",
        code: SESSION_ENDED,
      });
    }

    // ADR 0229 fork 10 (the founder, 2026-09-27, item 78, "Refresh refuses
    // lapsed (Recommended)"): an account whose unproven password has lapsed
    // (fork 8) mints nothing here either. Until then a registrant who signed
    // in inside the seven days kept an unverified session for as long as they
    // kept refreshing, each refresh minting a new 7-day refresh token. The
    // person signs in by emailed code instead (fork 6 then removes that
    // password). A dev-bypass session is not the password's (it is minted
    // without one, and only where `devBypassEnvEnabled()` holds, never in
    // production), so it is not refused for it.
    const devBypassSession =
      payload.devBypass === true && devBypassEnvEnabled();
    if (
      !devBypassSession &&
      holdsUnprovenPassword(user) &&
      unprovenPasswordHasLapsed(user, Date.now())
    ) {
      throw new UnauthorizedException({
        message:
          "This session was signed out because its password was never confirmed. Sign in with a code emailed to you.",
        code: SESSION_ENDED,
      });
    }

    // Carry the dev-bypass marker across the refresh. Without this the
    // override silently lapsed after 15 minutes: the new payload is rebuilt
    // from the row, the row says false, and the founder was bounced to
    // /verify-email mid-session with no event to point at. A lapse on a
    // timer is the worst shape of this bug — it looks like the fix never
    // worked rather than like it expired.
    //
    // Both gates are re-checked HERE, at refresh time, not inherited: a
    // marked refresh token presented to a production server mints an
    // ordinary session, exactly as if the marker were absent.
    const devBypass = devBypassSession;

    // Carried, never renewed: a refresh is not a sign-in (ADR 0229).
    const authTime =
      typeof payload.auth_time === "number" ? payload.auth_time : null;
    // ADR 0406: this refresh token is used up here. Its session moves on to a
    // new one; an id the session already moved past revokes it (reuse); a
    // token signed before ADR 0406 is adopted into a session once.
    const { fid, jti } = payload;
    const bind =
      typeof fid === "string" && typeof jti === "string"
        ? () => this.refreshFamilies.rotate(payload.sub, fid, jti)
        : () =>
            this.refreshFamilies.adoptLegacy(payload.sub, refreshToken, authTime);

    const house = tokenHouse(payload);
    const tokens = await this.generateTokens(
      user,
      devBypass,
      house,
      authTime,
      bind,
    );
    if (house && tokens.restaurantId !== house) {
      this.logger.log(
        `refreshAccessToken: ${payload.sub} is no longer a member of ${house}; ` +
          `the new session names no house`,
      );
      return { ...tokens, houseAccessEnded: { restaurantId: house } };
    }
    return tokens;
  }

  /**
   * Logout (invalidate tokens)
   *
   * QA round 11, R11-07: only the 15-minute access token was refused after a
   * sign-out; the 7-day refresh token on the same device went on minting
   * pairs. The refresh token this device holds is now refused too, until it
   * would have expired. It is checked against the refresh secret and must
   * belong to the person signing out, so a caller cannot use this route to
   * end somebody else's session. Refresh tokens minted earlier in the
   * session, or copied off the device, end with the session's row (ADR 0406).
   * What this does NOT end: a socket that is already open.
   */
  async logout(
    userId: string,
    accessToken?: string,
    refreshToken?: unknown,
  ): Promise<void> {
    if (accessToken) {
      const decoded = this.jwtService.decode(accessToken) as {
        exp?: number;
      } | null;
      if (decoded?.exp) {
        const expiresAt = new Date(decoded.exp * 1000);
        await this.tokenBlacklistService.blacklistToken(accessToken, expiresAt);
      }
    }
    if (typeof refreshToken === "string" && refreshToken.length > 0) {
      let payload: { sub?: string; exp?: number } | null = null;
      try {
        payload = this.jwtService.verify(refreshToken, {
          secret: this.jwtRefreshSecret,
        });
      } catch {
        payload = null; // expired or not ours: nothing to end
      }
      if (payload?.sub === userId && typeof payload.exp === "number") {
        await this.tokenBlacklistService.blacklistToken(
          refreshToken,
          new Date(payload.exp * 1000),
        );
      }
    }
    // ADR 0406: logout ends every refresh token of this session too -- this
    // one session, not the person's other devices (a session-version bump
    // would end them all). The guard verified this token before here. Last,
    // because it can refuse (503): the two tokens above are dead by then.
    const familyId = this.familyIdOfAccessToken(accessToken);
    if (familyId) {
      await this.refreshFamilies.revoke(userId, familyId, "logout");
    }
    this.logger.log(`User logged out: ${userId}`);
  }

  /** The refresh family a verified access token names (ADR 0406), or null. */
  familyIdOfAccessToken(accessToken?: string): string | null {
    return accessToken ? familyIdOf(this.jwtService.decode(accessToken)) : null;
  }

  private get refreshFamilies(): RefreshFamilies {
    return new RefreshFamilies(this.databaseService.supabase, this.logger);
  }

  /**
   * Re-issue the session in another house the person is a member of. This is
   * also how a person with several houses chooses one after signing in (ADR
   * 0164): their session names no house until they do.
   *
   * Membership only (ADR 0164, founder 2026-09-18): an active
   * `user_restaurant_access` row in the target, and nothing else. Until
   * 2026-09-18 an organisation fallback opened any house of the person's
   * organisation(s) with no row there (7 person-house pairs in production, all
   * simulation accounts; it served 2 sessions, both the Sim Bistro owner on
   * 2026-09-03). It opens nothing now. `generateTokens` does the check, as it
   * does for every minter, so this route cannot disagree with them.
   *
   * The dev-bypass marker survives a switch only where it would survive a
   * refresh: the session carried it and this server honours it. Without that, a
   * dev-bypass account with several houses would choose one and be sent to
   * /verify-email.
   */
  async switchRestaurant(
    userId: string,
    targetRestaurantId: string,
    devBypass = false,
    authTime: number | null = null,
    familyId: string | null = null,
  ): Promise<TokenPair> {
    const { data: user, error: userErr } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    if (userErr) {
      this.logger.error(
        `switchRestaurant could not read ${userId}: ${userErr.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not switch houses right now. Nothing was done; try again.",
      );
    }
    if (!user) {
      throw new UnauthorizedException("User not found");
    }

    // A house switch is not a sign-in: the session's auth_time is carried.
    // It stays the SAME session (ADR 0406): the new refresh token carries the
    // session's current id, so a switch never forks a second live session
    // out of a 15-minute access token. A token from before ADR 0406 names
    // none, and starts one.
    const tokens = await this.generateTokens(
      user,
      devBypass && devBypassEnvEnabled(),
      targetRestaurantId,
      authTime,
      familyId ? () => this.refreshFamilies.current(userId, familyId) : null,
    );
    if (tokens.restaurantId !== targetRestaurantId) {
      throw new ForbiddenException({
        message: "You are not a member of that house.",
        code: "NOT_A_MEMBER",
      });
    }
    return tokens;
  }

  /**
   * Generate access and refresh tokens using ConfigService-managed secrets.
   * Studio roles are fetched from user_roles table and embedded in app_metadata.roles
   * so FastAPI require_studio_role() can authorize studio API calls without a DB round-trip.
   */
  /**
   * A session for an account whose owner just proved who they are by a path
   * that is not a password -- a passkey or an emailed code (ADR 0222 / 0229,
   * founder 2026-09-25 item 29). The caller has already verified the proof;
   * this hands the proven account to the same `signIn` a password uses, so
   * membership, the hint/chooseHouse rule (ADR 0164) and every other claim
   * follow exactly the password path.
   *
   * Until the ADR 0090 audit of PR #479 (2026-09-26) this minted directly
   * against the stale `users.restaurant_id` column instead: a multi-house
   * account never saw the chooser a password sign-in gives it, and a person
   * whose `restaurant_id` pointed at a house they had since left landed with
   * no house at all instead of being offered the ones they still hold.
   * `generateTokens` itself re-checks membership before naming a house, so
   * this was never a way to land in someone else's house -- but it could
   * still land you in the wrong one of your own, or in none, silently.
   */
  async issueSessionForVerifiedSignIn(
    userId: string,
    method: "passkey" | "email_code",
    provedEmail: string | null = null,
    lastHouses: unknown = null,
  ): Promise<SignInResult> {
    const { data: user, error } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !user) {
      throw new UnauthorizedException(
        "That account could not be read, so nobody was signed in.",
      );
    }
    this.logger.log(`Signed in by ${method}: ${user.user_id}`);
    const signedIn = await this.verifyEmailProvedByCode(
      user,
      method,
      provedEmail,
    );
    return this.signIn(signedIn, false, lastHouses, signedInNow());
  }

  /**
   * An emailed-code sign-in proves the mailbox, so it verifies the address
   * (ADR 0229; the founder, 2026-09-26, round 6, item 37: "emailed-code sign-in
   * marks email verified"). Written only when ALL hold:
   *   * the method is `email_code` -- a passkey proves the device, not the
   *     mailbox, and verifies nothing;
   *   * the caller passes the address the code was checked against
   *     (`SignInCodesService.verify` has already succeeded for it);
   *   * that address is still the account's address -- a code mailed to an
   *     address the account moved away from within its ten minutes proves the
   *     old mailbox, not the current one.
   *
   * The FIRST proof of the address also ends everything set up before it
   * (ADR 0229 fork 6; the founder, 2026-09-27, item 67, verbatim: "option 1 +
   * do what industry do for these, for security ops do what the industry
   * leaders do"). An unverified account's password was chosen by whoever typed
   * the address at `POST /auth/register/account`, which is public and proves
   * nothing -- possibly a stranger pre-registering someone else's address
   * (Sudhodanan & Paverd, "Pre-hijacked accounts", USENIX Security 2022). So in
   * ONE write, with the verification: `password_hash` goes to null and
   * `session_version` goes up by one, which signs out every token minted
   * before it (ADR 0225) -- the registrant's access and refresh tokens and
   * sockets included. Firebase does exactly this when an email link first
   * proves an address; Supabase drops unconfirmed identities when a verified
   * one arrives. The session minted here is minted from the row this write
   * returns, so it alone survives. When a password was removed, the address is
   * told (`unprovenPasswordRemovedEmailTemplate`; ASVS 5.0 6.3.7). The real
   * owner sets a new password on /profile or through "Forgot password?".
   *
   * The write is a compare-and-set on the address, `email_verified = false`
   * and the session version read just before, so an email change, a link
   * verification or a password write racing the sign-in makes it miss rather
   * than land on a row it did not examine (every password write moves the
   * session version, ADR 0225, so the version stands for the hash too). A miss re-reads and
   * retries (up to three times); if the row is by then verified or on another
   * address, there is nothing left to do here and it is returned as it is. A
   * failed write is logged and the session is minted unverified, from the
   * freshest row read: nothing was verified and nothing was removed, and the
   * person lands on /verify-email, the state they were already in.
   */
  private async verifyEmailProvedByCode(
    user: any,
    method: "passkey" | "email_code",
    provedEmail: string | null,
  ): Promise<any> {
    if (method !== "email_code" || user.email_verified === true) return user;
    const proved = (provedEmail ?? "").trim().toLowerCase();
    let row = user;
    for (let attempt = 0; attempt < 3; attempt++) {
      const current =
        typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
      if (row.email_verified === true || !proved || proved !== current) {
        return row;
      }
      const hadPassword =
        typeof row.password_hash === "string" && row.password_hash.length > 0;
      const from = sessionVersionOf(row);
      const write = this.databaseService.supabase
        .from("users")
        .update({
          email_verified: true,
          password_hash: null,
          session_version: from + 1,
        })
        .eq("user_id", row.user_id)
        .eq("email", row.email)
        .eq("email_verified", false)
        .eq("session_version", from);
      const { data, error } = await write.select("*").maybeSingle();
      if (error) {
        this.logger.error(
          `An emailed-code sign-in could not mark ${row.user_id} verified: ${error.message}`,
        );
        return row;
      }
      if (data) {
        this.websocketGateway?.endStaleSessions(
          row.user_id,
          sessionVersionOf(data),
        );
        this.logger.log(
          `Email verified by an emailed code: ${row.user_id}; every earlier session ended` +
            (hadPassword ? "; the unproven password was removed" : ""),
        );
        if (hadPassword) await this.mailUnprovenPasswordRemoved(data);
        return data;
      }
      // The row moved between the read and the write. Read it again.
      const { data: fresh, error: readErr } =
        await this.databaseService.supabase
          .from("users")
          .select("*")
          .eq("user_id", row.user_id)
          .maybeSingle();
      if (readErr || !fresh) {
        this.logger.error(
          `An emailed-code sign-in could not re-read ${row.user_id}: ${readErr?.message ?? "no row"}`,
        );
        return row;
      }
      row = fresh;
    }
    this.logger.error(
      `An emailed-code sign-in could not mark ${row.user_id} verified: the row kept moving`,
    );
    return row;
  }

  /**
   * Tell the address an emailed code (or a link clicked after the lapse, fork
   * 8) just proved that the password set before it was removed (ADR 0229
   * fork 6). Never throws: the removal already
   * happened and the sign-in must not fail because a notice did not go out.
   */
  private async mailUnprovenPasswordRemoved(
    row: any,
    by: "code" | "link" = "code",
  ): Promise<boolean> {
    const to = typeof row?.email === "string" ? row.email.trim() : "";
    try {
      if (!to) return false;
      const result = await this.gmailService.sendEmail({
        to: [to],
        subject:
          "Your Mudavym account: a password nobody confirmed was removed",
        html: unprovenPasswordRemovedEmailTemplate({
          at: new Date().toISOString(),
          by,
        }),
      });
      if (!result?.success) {
        this.logger.warn(
          `unproven password removed for ${row.user_id}: the notice was not delivered -- ${result?.error}`,
        );
        return false;
      }
      return true;
    } catch (e) {
      this.logger.error(
        `unproven password removed for ${row?.user_id}: the notice threw -- ${(e as Error).message}`,
      );
      return false;
    }
  }

  /**
   * The session version a new pair is minted under (ADR 0225).
   *
   * The caller's `users` row when it carries the column: that row is the one
   * the credential was checked against, so a sign-in that verified the OLD
   * password just before a change is minted under the OLD version and is
   * refused on its first request. A caller that passes something else (a
   * hand-built object, or a row read before the column existed) gets the
   * current version from the database; a failed read mints nothing (503),
   * since a guessed version is either a session a reset should have ended or
   * one that dies on its first request.
   */
  private async sessionVersionFor(user: any): Promise<number> {
    if (user && Object.prototype.hasOwnProperty.call(user, "session_version")) {
      return sessionVersionOf(user);
    }
    const { data, error } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("user_id", user?.user_id)
      .maybeSingle();
    if (error) {
      this.logger.error(
        `sessionVersionFor could not read ${user?.user_id}: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not start your session. Nothing was done; try again.",
      );
    }
    return sessionVersionOf(data);
  }

  /**
   * Set a new password and end every session minted before it, in ONE write
   * (ADR 0225): `password_hash` and `session_version + 1` together,
   * compare-and-set on the version read just before. Two changes racing each
   * other both land, one version apart, so each ends the sessions the other
   * started from; neither is lost. Returns the updated row (its new version
   * is what the surviving session is minted under), and closes the person's
   * sockets that are now stale.
   *
   * A write that cannot be made fails the whole change: a password that
   * changed while the old sessions stayed open is the state this exists to
   * prevent.
   *
   * `expectedCurrentHash` (R1, audit 3aaaf502e, 2026-09-26): when the caller
   * already proved knowledge of a specific current password (changePassword,
   * which read and bcrypt-compared it before calling here), that same hash
   * — `null` if the account had none — is passed in and the CAS below
   * matches it as well as the version. Without this, the write matched only
   * `session_version`, so a caller who verified an OLD hash could still land
   * its write on top of a row whose hash had since moved (e.g. the victim's
   * own concurrent resetPassword), silently overwriting a password it never
   * actually proved knowledge of. resetPassword itself needs no such check —
   * it authenticates by the reset token, not by a compared password — so it
   * omits the argument and this stays a plain session_version CAS for it.
   */
  private async setPasswordEndingSessions(
    userId: string,
    passwordHash: string,
    caller: string,
    expectedCurrentHash?: string | null,
    provedEmail?: string | null,
  ): Promise<any> {
    const checkHash = expectedCurrentHash !== undefined;
    const proved =
      typeof provedEmail === "string" ? provedEmail.trim().toLowerCase() : "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: current, error: readErr } =
        await this.databaseService.supabase
          .from("users")
          .select("*")
          .eq("user_id", userId)
          .maybeSingle();
      if (readErr || !current) {
        this.logger.error(
          `${caller} could not read ${userId} before the password write: ` +
            `${readErr?.message ?? "no row"}`,
        );
        // A read that failed is a fault to retry; only a missing row is the
        // caller's own mistake.
        if (readErr) throw new ServiceUnavailableException(PASSWORD_FAULT);
        throw new BadRequestException("Failed to update password");
      }

      if (checkHash && current.password_hash !== expectedCurrentHash) {
        // The password this caller verified is no longer the one on the
        // row — someone else (a reset, another device) changed it in the
        // gap between that check and this write. Do not write on top of
        // it; that is exactly the race this argument exists to close.
        this.logger.warn(
          `${caller}: ${userId}'s password changed elsewhere between the ` +
            "check and the write; refusing to overwrite it",
        );
        throw new ConflictException(
          "Your password was changed elsewhere just now. Sign in again and retry.",
        );
      }

      // A reset link is for the address it was mailed to. When the account
      // has moved to another address since (changeUnverifiedEmail), the link
      // went to a mailbox that is no longer the account's, so it must not
      // set the password. The check is inside the loop so a retry after a
      // version race re-reads the address too.
      if (
        provedEmail !== undefined &&
        (typeof current.email !== "string" ||
          current.email.trim().toLowerCase() !== proved)
      ) {
        this.logger.warn(
          `${caller}: a reset for ${userId} was mailed to an address that is ` +
            "no longer the account's; refusing it",
        );
        throw new BadRequestException("Invalid or expired reset link");
      }

      const from = sessionVersionOf(current);
      // ADR 0229 fork 6 (item 67): a reset link proves the mailbox it was
      // mailed to, as an emailed code does, so when that is still the
      // account's address the same write verifies it (what Auth0 does on a
      // reset). The password just set is then a PROVED one, and a later
      // emailed code, finding the address already verified, leaves it alone
      // instead of removing it as unproven.
      const verifies =
        proved.length > 0 &&
        current.email_verified !== true &&
        typeof current.email === "string" &&
        current.email.trim().toLowerCase() === proved;
      let updateQuery = this.databaseService.supabase
        .from("users")
        .update({
          password_hash: passwordHash,
          session_version: from + 1,
          ...(verifies ? { email_verified: true } : {}),
        })
        .eq("user_id", userId)
        .eq("session_version", from);
      if (verifies) updateQuery = updateQuery.eq("email", current.email);
      if (checkHash) {
        updateQuery =
          expectedCurrentHash === null
            ? updateQuery.is("password_hash", null)
            : updateQuery.eq("password_hash", expectedCurrentHash);
      }
      const { data: written, error: writeErr } = await updateQuery.select(
        "*",
      );
      if (writeErr) {
        this.logger.error(`${caller} failed: ${writeErr.message}`);
        throw new ServiceUnavailableException(PASSWORD_FAULT);
      }
      if (Array.isArray(written) && written.length === 1) {
        const row = written[0];
        this.websocketGateway?.endStaleSessions(userId, sessionVersionOf(row));
        // ADR 0406: every refresh family of the person ends with them.
        await this.refreshFamilies.revokeAll(userId, "password");
        return row;
      }
      // Another change moved the version between the read and the write.
      // Read again and write on top of it.
    }
    this.logger.error(
      `${caller}: the session version of ${userId} kept moving; gave up after 3 tries`,
    );
    throw new ConflictException(
      "Your password was being changed somewhere else at the same moment. Try again.",
    );
  }

  /**
   * `authTime` is the `auth_time` claim (ADR 0229): pass `signedInNow()` only
   * from an interactive sign-in, the carried value from refresh or a house
   * switch, and nothing otherwise. The default is null -- a new call site that
   * forgets it mints a session that is NOT recent, which fails closed.
   *
   * `bind` ties the pair to an existing refresh family (ADR 0406): a refresh
   * rotates one, a house switch keeps one. Without it the pair starts a new
   * session whose 30-day limit runs from `authTime` (or now). It runs after
   * every read above it can fail, so a failed read never uses up a refresh
   * token.
   */
  private async generateTokens(
    user: any,
    devBypass = false,
    house: string | null = null,
    authTime: number | null = null,
    bind: (() => Promise<FamilyBinding>) | null = null,
  ): Promise<TokenPair> {
    // Fetch active studio roles for this user
    let studioRoles: string[] = [];
    try {
      const { data } = await this.databaseService.supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.user_id)
        .is("revoked_at", null);
      studioRoles = (data ?? []).map((r: any) => r.role);
    } catch {
      // Non-critical — studio endpoints will just reject with 403
    }

    // Membership only (ADR 0164): the pair names `house` only where the person
    // holds an active access row there, and its role is that row's role. With
    // no row it names no house and carries no role. This is the one place a
    // token is minted, so every door (sign-in, refresh, switch, join,
    // register, verify) is held to it. Until 2026-09-18 it minted whatever
    // house the caller passed, with the account-wide `users.role` when no row
    // existed and a swallowed read error besides.
    let restaurantId: string | null = null;
    let restaurantRole: string | null = null;
    if (house) {
      const { data: membership, error: membershipError } =
        await this.databaseService.supabase
          .from("user_restaurant_access")
          .select("role")
          .eq("user_id", user.user_id)
          .eq("restaurant_id", house)
          .eq("is_active", true)
          .maybeSingle();
      if (membershipError) {
        this.logger.error(
          `generateTokens could not read ${user.user_id}'s membership of ${house}: ` +
            membershipError.message,
        );
        throw new ServiceUnavailableException(
          "Could not confirm your membership of this house. Nothing was done; try again.",
        );
      }
      if (membership) {
        restaurantId = house;
        restaurantRole = membership.role ?? null;
      }
    }

    const payload = {
      sub: user.user_id,
      email: user.email,
      role: restaurantRole,
      restaurantId,
      // `devBypass` is only ever true on the one call from `devBypassLogin`,
      // which has already re-checked the env gate itself. The database row is
      // untouched; this is a claim about the SESSION, not about the account.
      emailVerified: devBypass ? true : (user.email_verified ?? false),
      // Spread, not `devBypass: devBypass` — a normal token must not carry the
      // key at all. A signed `false` would be a second way to say "not a dev
      // session", and readers would have to handle both.
      ...(devBypass ? { devBypass: true } : {}),
      ...(authTime !== null ? { auth_time: authTime } : {}),
      app_metadata: { roles: studioRoles },
      // ADR 0225: the session version this pair is minted under.
      sv: await this.sessionVersionFor(user),
    };

    // ADR 0406: the pair belongs to one session, and neither token outlives
    // its 30-day limit.
    const family = bind
      ? await bind()
      : await this.refreshFamilies.start(user.user_id, authTime);
    const life = tokenLifetimes(family.absoluteExpiresAt);

    const accessToken = this.jwtService.sign(
      { ...payload, fid: family.familyId },
      { secret: this.jwtSecret, expiresIn: life.access },
    );

    const refreshToken = this.jwtService.sign(
      { ...payload, fid: family.familyId, jti: family.jti },
      { secret: this.jwtRefreshSecret, expiresIn: life.refresh },
    );

    return {
      accessToken,
      refreshToken,
      restaurantId,
    };
  }

  /**
   * Verify Google OAuth token
   */
  private async verifyGoogleToken(token: string): Promise<any> {
    try {
      // The token goes in `params` so axios encodes it (a `&` or `#` in a
      // hostile token must not rewrite the query Google sees), and a stalled
      // Google must not hold the sign-in request open (P-12).
      const response = await axios.get("https://oauth2.googleapis.com/tokeninfo", {
        params: { id_token: token },
        timeout: 8000,
      });
      const data = response.data;

      const expectedClientId = (
        this.configService.get<string>("GOOGLE_CLIENT_ID") ?? ""
      ).trim();
      // Fail closed, as the Microsoft path now does. This used to read
      // `if (expectedClientId && data.aud !== expectedClientId)` — so an unset
      // GOOGLE_CLIENT_ID silently removed the audience check entirely, and any
      // Google ID token minted for any application would have been accepted.
      // An unconfigured provider must refuse, never wave through.
      if (!expectedClientId) {
        throw new UnauthorizedException(
          "Google sign-in is not configured on this server.",
        );
      }
      if (data.aud !== expectedClientId) {
        throw new UnauthorizedException("Invalid Google token audience");
      }

      // Accounts are matched by email, so an unverified address would let
      // anyone who can put a string in a Google profile claim someone else's
      // WineOps account. tokeninfo returns this as the string "true".
      if (String(data.email_verified) !== "true") {
        throw new UnauthorizedException(
          "Your Google email address is not verified",
        );
      }

      if (!data.email) {
        throw new UnauthorizedException("Google token missing email");
      }

      // `sub` is what binds the token to a row in `user_oauth_accounts`. The
      // address is not the identity, so a token that will not say WHICH Google
      // account it is cannot be matched against a link.
      if (typeof data.sub !== "string" || data.sub.length === 0) {
        throw new UnauthorizedException("Google token missing subject");
      }

      return {
        sub: data.sub,
        email: data.email,
        name: data.name || data.given_name || data.email,
      };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      this.logger.error(`Google token verification failed: ${error}`);
      throw new UnauthorizedException("Failed to verify Google token");
    }
  }

  /**
   * Verify a Microsoft ID token.
   *
   * This used to send the body string to `https://graph.microsoft.com/v1.0/me`
   * as a Bearer token and trust whatever address came back. Graph answers for
   * ANY valid Microsoft access token, including one minted by an unrelated
   * Azure application: no audience, no issuer, no signature, no verified
   * address. Combined with resolving the account by email alone, that let a
   * token for one of our users' addresses sign the holder in as that user.
   *
   * The verification now lives in `microsoft-id-token.ts` and does the work
   * itself — RS256 against the published JWKS, `aud` equal to
   * MICROSOFT_CLIENT_ID, exact `iss`, expiry, and a verified address. It fails
   * closed on every unset piece of configuration; see that file's header.
   */
  private async verifyMicrosoftToken(token: string): Promise<{
    oid: string;
    email: string;
    name: string;
  }> {
    const config = resolveMicrosoftOidcConfig((key) =>
      this.configService.get<string>(key),
    );
    const identity = await this.microsoftIdTokens.verify(token, config);
    return {
      oid: identity.oid,
      email: identity.email,
      name: identity.name,
    };
  }

  /**
   * The person behind a token, with their role IN THE HOUSE THE TOKEN NAMES.
   *
   * `JwtStrategy.validate` builds `req.user` from this on every request, and
   * `RolesGuard` gates every `@Roles` route on its `role`. That role used to be
   * the global `users.role`, one value for every house (PR #393 round-3 audit,
   * finding 1; v3.0-TECH-DEBT 44.1q; ADR 0162 answer A). It is read in the
   * token's house and returned as `house_role`: null is no role.
   *
   * Membership only (ADR 0164, founder 2026-09-18): a token that names a house
   * where the person holds no active access row is refused, 401 with code
   * `HOUSE_ACCESS_ENDED` and the house it named, so a person removed from a
   * house is out of it on their next request, not at their next sign-in
   * (44.1r). The client refreshes, the refresh names no house and says which
   * one ended, and the person chooses. [Until 2026-09-18 such a token was
   * admitted with no role, and every route without `@Roles` still answered it;
   * a `users` row naming the house also counted as membership.]
   *
   * A token that names no house carries no house and no role (ADR 0164, R4;
   * 44.1t): `users.role` is never read for a session.
   *
   * Both reads run side by side, so the check adds no round trip. A failed
   * read is a 503, never an answer about the person.
   */
  async validateJwtPayload(payload: JwtPayload): Promise<any> {
    const house = tokenHouse(payload);
    const [{ data: user, error: userError }, houseAccess] = await Promise.all([
      this.databaseService.supabase
        .from("users")
        .select("*")
        .eq("user_id", payload.sub)
        .maybeSingle(),
      house
        ? this.databaseService.supabase
            .from("user_restaurant_access")
            .select("role")
            .eq("user_id", payload.sub)
            .eq("restaurant_id", house)
            .eq("is_active", true)
            .maybeSingle()
        : Promise.resolve(null),
    ]);

    if (userError) {
      this.logger.error(
        `validateJwtPayload could not read ${payload.sub}: ${userError.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not confirm who you are right now. Nothing was done; try again.",
      );
    }
    if (!user) {
      throw new UnauthorizedException("User not found");
    }

    // ADR 0225: a token from a session a password reset or change signed out
    // is refused on its next request. The row above is read on every request
    // already, so this costs no query.
    if (!sessionIsCurrent(payload, user)) {
      throw new UnauthorizedException({
        message: "This session was signed out. Sign in again.",
        code: SESSION_ENDED,
      });
    }

    if (!house) {
      return { ...user, house_role: null };
    }

    if (!houseAccess || houseAccess.error) {
      this.logger.error(
        `validateJwtPayload could not read the role of ${payload.sub} in ` +
          `${house}: ${houseAccess?.error?.message ?? "no answer"}`,
      );
      throw new ServiceUnavailableException(
        "Could not confirm your role in this house. Nothing was done; try again.",
      );
    }

    if (!houseAccess.data) {
      throw new UnauthorizedException({
        message: "Your access to this house has ended.",
        code: HOUSE_ACCESS_ENDED,
        restaurantId: house,
      });
    }

    return {
      ...user,
      house_role: roleInHouse(houseAccess.data),
    };
  }

  /**
   * The coordinate columns to write for a sign-up, or nothing.
   *
   * The whole of the calendar's weather overlay rests on this pair, and the
   * measurement that started ADR 0111 was that it is NULL on all 14 production
   * rows while 13 of them carry an address — the sign-up form resolved the
   * point from Google Places and dropped it. So the rule is stated once, here,
   * and it is deliberately conservative:
   *
   *  - Both numbers, or neither. A longitude with no latitude is not a location,
   *    and `restaurants.geog` (a generated column) only materialises when both
   *    are present anyway.
   *  - Finite and in range, or neither. `Infinity` and `NaN` survive JSON in
   *    some clients and would poison a `decimal` insert.
   *  - **Never a default.** There is no fallback city, no 0,0, no geocode of the
   *    typed address. NULL is the honest value for "this house has not asserted
   *    a point", and `/settings` renders it as a sentence.
   *
   * `google_place_id` is written only alongside a real pair: on its own it would
   * assert that the row is tied to a Google place while carrying no location,
   * and the column has a UNIQUE index that a stray value would occupy.
   */
  private coordinateColumns(
    dto: Pick<
      RegisterRestaurantDto,
      "latitude" | "longitude" | "googlePlaceId"
    >,
  ): {
    latitude?: number;
    longitude?: number;
    google_place_id?: string;
  } {
    const { latitude, longitude } = dto;
    const usable =
      typeof latitude === "number" &&
      Number.isFinite(latitude) &&
      Math.abs(latitude) <= 90 &&
      typeof longitude === "number" &&
      Number.isFinite(longitude) &&
      Math.abs(longitude) <= 180;

    if (!usable) return {};

    const placeId =
      typeof dto.googlePlaceId === "string" && dto.googlePlaceId.trim() !== ""
        ? { google_place_id: dto.googlePlaceId.trim() }
        : {};

    return { latitude, longitude, ...placeId };
  }

  /**
   * Whether another house already holds this place. A failed look-up is a
   * plain refusal (houseWriteError), never read as "free".
   */
  private async placeIsHeld(placeId: string): Promise<boolean> {
    const held = await this.databaseService.supabase
      .from("restaurants")
      .select("id")
      .eq("google_place_id", placeId)
      .maybeSingle();
    if (held.error)
      throw houseWriteError(
        "place look-up",
        held.error,
        "the place was not looked up",
      );
    return !!held.data;
  }

  /**
   * Opens the house row for `createFirstHouse`. On the signed-in /get-started
   * route a place another house already holds opens the house anyway, with its
   * pin and without the place id -- the founder, 2026-10-02: "Open it, keep the
   * pin (Recommended)". The public register route opens its house through
   * `createFirstHouse` too since DD-r104-6 PR 2, but with `refuseHeldPlace`:
   * it refuses a held place and says so (the founder, 2026-10-08, OPEN-1:
   * "Refuse, say it exists (Recommended)"). Its look-up runs in
   * `createFirstHouse` before anything is written, so here a refusing caller
   * only meets the race: a place taken after its look-up is refused the same
   * way, never re-inserted without the id.
   * Whether one house per place is a rule at all is still OPEN (ADR 0265).
   *
   * On this route nothing tells a held place from a free one, the time taken
   * included: a row with a place id always costs the same two calls, a
   * look-up of the place and one insert, with the id or without it. A place
   * taken between the two (a 23505 on idx_restaurants_google_place_id, which
   * `isSharedPlace` reads) is inserted once more without the id; only a race
   * reaches that. Only the server log says the place was held.
   *
   * `insert` is the writer's own `.from("restaurants").insert({...})`, kept
   * inline there so the capture-contract guard reads its columns; it is called
   * with the place id to write, or undefined. The look-up and both inserts
   * select `id` only: nothing reads the place id back (claim
   * F006-NO-ROUTE-READS-THE-PLACE-ID).
   */
  private async insertHouseRow(
    placeId: string | undefined,
    insert: (googlePlaceId: string | undefined) => PromiseLike<HouseRowAnswer>,
    refuseHeldPlace = false,
  ): Promise<HouseRowAnswer> {
    if (refuseHeldPlace) {
      const answer = await insert(placeId);
      if (placeId && isSharedPlace(answer.error)) throw new PlaceAlreadyAHouse();
      return answer;
    }
    let keep = placeId;
    if (placeId && (await this.placeIsHeld(placeId))) keep = undefined;
    let answer = await insert(keep);
    if (keep && isSharedPlace(answer.error)) {
      keep = undefined;
      answer = await insert(undefined);
    }
    if (placeId && !keep && !answer.error)
      this.logger.log(
        `House ${answer.data?.id} opened without its place id: the place is already held (F-006).`,
      );
    return answer;
  }

  /**
   * Creates only an identity. The first restaurant is deliberately created
   * after verification, from the restaurant screen in the arrival flow.
   */
  async registerAccount(
    dto: RegisterAccountDto,
  ): Promise<TokenPair & { verificationMail: VerificationMail }> {
    const email = dto.email.toLowerCase().trim();
    // bcrypt runs on the libuv pool, so starting it here lets it work while
    // the address lookup is on the wire. The no-op catch only keeps a throw
    // before the await below (an address already taken, a failed lookup) from
    // being an unhandled rejection; the await still sees the real error.
    const hashing = bcrypt.hash(dto.password, this.SALT_ROUNDS);
    hashing.catch(() => undefined);
    if (await this.emailAlreadyRegistered(email)) {
      throw new BadRequestException("Email already registered");
    }

    const passwordHash = await hashing;
    const { data: user, error } = await this.databaseService.supabase
      .from("users")
      .insert({
        email,
        password_hash: passwordHash,
        name: dto.name.trim(),
        restaurant_id: null,
        role: "owner",
        email_verified: false,
      })
      .select()
      .single();
    if (error || !user) {
      throw new BadRequestException(
        `Registration failed: ${error?.message ?? "account was not created"}`,
      );
    }

    // Awaited, and its result said (proposal §5 I15, "A failed send is said
    // to the person"): until OB-3 this was fire-and-forget, so a refused send
    // was only logged and the new account was told "please verify" about a
    // mail that never left. A failed send never fails the sign-up -- the
    // account exists either way, and the page offers a resend.
    const verificationMail = await this.queueEmailVerification(
      user.user_id,
      email,
    );
    // A new account has no house yet (ADR 0213), so its session names none
    // (ADR 0164): no house, no role, until createFirstHouse opens one.
    const tokens = await this.generateTokens(user, false, null, signedInNow());
    return { ...tokens, verificationMail };
  }

  /**
   * Google registration is separate from Google sign-in. It may create an
   * account with no tenant, but it can never attach the caller to an existing
   * restaurant; that remains invitation-only.
   */
  async registerAccountWithGoogle(googleToken: string): Promise<TokenPair> {
    const googleUser = await this.verifyGoogleToken(googleToken);
    const email = googleUser.email.toLowerCase().trim();
    if (await this.emailAlreadyRegistered(email)) {
      throw new ConflictException(
        "An account already uses this email. Sign in instead.",
      );
    }

    const { data: user, error } = await this.databaseService.supabase
      .from("users")
      .insert({
        email,
        password_hash: null,
        name: googleUser.name,
        restaurant_id: null,
        role: "owner",
        email_verified: true,
        oauth_provider: "google",
        oauth_id: googleUser.sub,
      })
      .select()
      .single();
    if (error || !user) {
      throw new BadRequestException(
        `Registration failed: ${error?.message ?? "account was not created"}`,
      );
    }

    const { error: linkError } = await this.databaseService.supabase
      .from("user_oauth_accounts")
      .insert({
        user_id: user.user_id,
        provider: "google",
        provider_user_id: googleUser.sub,
      });
    if (linkError) {
      await this.databaseService.supabase
        .from("users")
        .delete()
        .eq("user_id", user.user_id);
      throw new BadRequestException(
        `Registration failed: ${linkError.message}`,
      );
    }

    // A new account has no house yet (ADR 0213), so its session names none
    // (ADR 0164): no house, no role, until createFirstHouse opens one.
    return this.generateTokens(user, false, null, signedInNow());
  }

  /**
   * Creates the verified owner's first house and returns a tenant-scoped token.
   * It refuses accounts that already own a house so retries cannot create
   * duplicate tenants.
   */
  async createFirstHouse(
    userId: string,
    dto: CreateFirstHouseDto,
    authTime: number | null = null,
    opts: { refuseHeldPlace?: boolean } = {},
  ): Promise<TokenPair & { restaurantId: string }> {
    const { data: user, error: userReadError } =
      await this.databaseService.supabase
        .from("users")
        .select("*")
        .eq("user_id", userId)
        .single();
    if (userReadError || !user)
      throw new UnauthorizedException("User not found");
    if (!user.email_verified)
      throw new ForbiddenException("Verify your email before creating a house");
    if (user.restaurant_id)
      throw new ConflictException("This account already has a house");
    // `users.restaurant_id` is only the house the account signed up into. A
    // person who joined by invite before proving the address holds a
    // membership (active, or held until they accept it, ADR 0229 fork 13)
    // with `restaurant_id` null; opening a first house for them would make
    // them owner of a stray tenant and leave the invitation unaccepted. A row
    // that ended (left, or removed) does not count: that person may open one.
    const { data: member, error: memberErr } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("id")
        .eq("user_id", userId)
        .or("is_active.eq.true,held_since.not.is.null")
        .limit(1)
        .maybeSingle();
    if (memberErr) {
      this.logger.error(
        `createFirstHouse could not read ${userId}'s memberships: ${memberErr.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not check your houses right now. Nothing was opened; try again.",
      );
    }
    if (member)
      throw new ConflictException({
        message:
          "This account already belongs to a house, or has one waiting for it",
        code: "ALREADY_IN_A_HOUSE",
      });

    let orgId: string | null = null;
    let restaurantId: string | null = null;
    const refuseHeldPlace = opts.refuseHeldPlace === true;
    try {
      // The public register route refuses a held place before anything is
      // written (the founder, 2026-10-08, F-006 OPEN-1); see insertHouseRow.
      const placeId = this.coordinateColumns(dto).google_place_id;
      if (refuseHeldPlace && placeId && (await this.placeIsHeld(placeId)))
        throw new PlaceAlreadyAHouse();

      const { data: org, error: orgError } = await this.databaseService.supabase
        .from("organizations")
        .insert({ name: `${dto.restaurantName} Group`, owner_id: userId })
        .select()
        .single();
      if (orgError || !org)
        throw houseWriteError(
          "organization",
          orgError,
          "organization was not created",
        );
      orgId = org.id;

      const baseSlug = slugBase(dto.restaurantName);
      const coords = this.coordinateColumns(dto);
      const insertRow = (google_place_id: string | undefined) =>
        this.databaseService.supabase
          .from("restaurants")
          .insert({
            name: dto.restaurantName,
            slug: `${baseSlug}-${crypto.randomBytes(3).toString("hex")}`,
            email: dto.restaurantEmail ?? user.email,
            address: { street: dto.address },
            city: dto.city,
            country: dto.country,
            state_province: dto.stateProvince,
            postal_code: dto.postalCode,
            neighborhood: dto.neighborhood,
            phone: dto.restaurantPhone,
            // Item 62 (2026-09-27): the browser's zone, validated against
            // Intl, or nothing — never a caller-typed string trusted as-is.
            // See sign-up-timezone.ts.
            timezone: resolveSignUpTimezone(dto.timezone),
            currency: dto.currency ?? null,
            organization_id: orgId,
            latitude: coords.latitude,
            longitude: coords.longitude,
            google_place_id,
          })
          .select("id")
          .single();
      const { data: restaurant, error: restaurantError } =
        await this.insertHouseRow(coords.google_place_id, insertRow, refuseHeldPlace);
      if (restaurantError || !restaurant)
        throw houseWriteError(
          "restaurant",
          restaurantError,
          "restaurant was not created",
        );
      restaurantId = restaurant.id;

      // The onboarding row goes first and on its own: its UNIQUE(user_id) is
      // what stops a second, concurrent first house by the same account
      // before either touches `users` (F-006 OPEN-6, option b). A rolled-back
      // house takes the row with it (ON DELETE CASCADE), so a retry is free.
      const claim = await this.databaseService.supabase
        .from("user_onboarding_progress")
        .insert({ user_id: userId, restaurant_id: restaurantId });
      if (claim.error)
        throw houseWriteError(
          "onboarding row",
          claim.error,
          "the onboarding row was not written",
        );

      const writes = await Promise.all([
        this.databaseService.supabase.from("organization_members").insert({
          organization_id: orgId,
          user_id: userId,
          role: "owner",
        }),
        this.databaseService.supabase.from("user_restaurant_access").insert({
          user_id: userId,
          restaurant_id: restaurantId,
          role: "owner",
          invited_via: null,
          is_active: true,
        }),
        this.databaseService.supabase
          .from("users")
          .update({ restaurant_id: restaurantId, role: "owner" })
          .eq("user_id", userId),
      ]);
      const failed = writes.find((write) => write.error);
      if (failed?.error)
        throw houseWriteError(
          "access rows",
          failed.error,
          "an access row was not written",
        );

      // The membership row above is written before this mint, so
      // generateTokens finds it and names the new house with its owner role
      // (ADR 0164: every mint is membership-checked in one place).
      const tokens = await this.generateTokens(
        { ...user, restaurant_id: restaurantId, role: "owner" },
        false,
        restaurantId,
        authTime,
      );
      return { ...tokens, restaurantId: restaurantId as string };
    } catch (error) {
      if (restaurantId)
        await this.databaseService.supabase
          .from("restaurants")
          .delete()
          .eq("id", restaurantId);
      if (orgId)
        await this.databaseService.supabase
          .from("organizations")
          .delete()
          .eq("id", orgId);
      throw refuseHouseOpening(
        refuseHeldPlace ? "registerRestaurant" : "createFirstHouse",
        error,
        this.logger,
      );
    }
  }

  /**
   * Path B, kept as a door that only opens for a proved address (DD-r104-6
   * PR 2, r105). It used to create the owner, unverified, with a house in the
   * same call, while `createFirstHouse` refused the same account until it was
   * verified: two doors into one house, two rules. Now there is one rule and
   * one writer. The address must already belong to a verified account, proved
   * by its own password (the same check as sign-in), and the house is opened by
   * `createFirstHouse` -- org, restaurant and onboarding row in the one
   * compensating unit it already has. Everything else gets the same words, so
   * the answer cannot be used to learn which addresses are accounts.
   */
  async registerRestaurant(
    dto: RegisterRestaurantDto,
    ctx: LoginContext = {},
  ): Promise<TokenPair & { restaurantId: string }> {
    let user: { user_id: string; email_verified?: boolean } | null = null;
    try {
      user = await this.passwordCheckWithBackoff(dto.email, dto.password, ctx);
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    }
    if (!user || !user.email_verified)
      throw new ForbiddenException(
        "A house opens only for an address that is verified. Sign up, verify the address, then open the house.",
      );
    return this.createFirstHouse(
      user.user_id,
      {
        restaurantName: dto.restaurantName,
        address: dto.address,
        city: dto.city,
        country: dto.country,
        stateProvince: dto.stateProvince,
        postalCode: dto.postalCode,
        neighborhood: dto.neighborhood,
        restaurantEmail: dto.restaurantEmail,
        restaurantPhone: dto.phone,
        timezone: dto.timezone,
        currency: dto.currency,
        latitude: dto.latitude,
        longitude: dto.longitude,
        googlePlaceId: dto.googlePlaceId,
      },
      // The password was just proved, so this is an interactive sign-in: the
      // pair carries auth_time, as `signIn` does, and a passkey can be added
      // without a second proof (car 6, ccd497369).
      signedInNow(),
      // A held place is refused on this door (F-006 OPEN-1), never opened without its id.
      { refuseHeldPlace: true },
    );
  }

  /**
   * Store a verification link and a `verify_email` code, and mail both in one
   * message (onboarding OB-3). Returns whether the mail went out, from
   * `sendEmail`'s own answer: 'sent' only when it said success. Never throws.
   *
   * A code that cannot be stored (the address is busy or locked for the day,
   * or the write failed) does not stop the mail: the link still goes, alone,
   * and the failure is logged. A link that cannot be stored stops it, because
   * a mail with neither would verify nothing.
   */
  private async queueEmailVerification(
    userId: string,
    email: string,
  ): Promise<VerificationMail> {
    try {
      const { data: verif, error: linkError } =
        await this.databaseService.supabase
          .from("email_verifications")
          .insert({ user_id: userId, email })
          .select("token")
          .single();
      if (linkError || !verif) {
        this.logger.warn(
          `Verification email not sent to ${email}: the link could not be stored` +
            (linkError ? ` (${linkError.message})` : ""),
        );
        return "not_sent";
      }

      let code: string | null = null;
      try {
        code = await this.verifyCodes.issueForEmailVerification(userId, email);
      } catch (err) {
        this.logger.warn(
          `Verification email to ${email} goes without a code: ${(err as Error).message}`,
        );
      }

      // FRONTEND_URL is a comma-separated CORS allow-list (cors-origins.ts);
      // canonicalOrigin() takes only its first entry (template-config.ts).
      const frontendUrl =
        canonicalOrigin(this.configService.get("FRONTEND_URL")) ||
        "https://mudavym.com";
      const verifyUrl = `${frontendUrl}/verify-email?token=${verif.token}`;

      // Always call sendEmail() — it handles lazy-init and falls back to mock if OAuth unconfigured
      const send = this.gmailService.sendEmail({
        to: [email],
        subject: VERIFY_EMAIL_SUBJECT,
        html: verifyEmailTemplate({ code, verifyUrl }),
      });
      // Bounded (onboarding OB-6): the caller answers a person waiting on a
      // button, and Gmail's messages.send has no timeout of its own. A send
      // still open at the bound is 'unconfirmed' -- it may yet leave -- and its
      // eventual answer is still logged.
      let bound: ReturnType<typeof setTimeout> | undefined;
      const settled = await Promise.race([
        send.then((answer) => ({ answer })),
        new Promise<null>((resolve) => {
          bound = setTimeout(() => resolve(null), VERIFICATION_SEND_BOUND_MS);
        }),
      ]).finally(() => clearTimeout(bound));
      if (settled === null) {
        this.logger.warn(
          `Verification email to ${email} unconfirmed: the mailer had not answered after ${VERIFICATION_SEND_BOUND_MS} ms`,
        );
        send.then(
          (late) =>
            late.success
              ? this.logger.log(
                  `Verification email to ${email} left after the bound (id: ${late.messageId})`,
                )
              : this.logger.warn(
                  `Verification email to ${email} refused after the bound: ${late.error}`,
                ),
          (err) =>
            this.logger.error(
              `Verification email to ${email} failed after the bound: ${(err as Error)?.message}`,
            ),
        );
        return "unconfirmed";
      }
      const result = settled.answer;

      if (!result.success) {
        this.logger.warn(
          `Verification email not delivered to ${email}: ${result.error}`,
        );
        return "not_sent";
      }
      this.logger.log(
        `Verification email sent to ${email} (id: ${result.messageId})`,
      );
      return "sent";
    } catch (err) {
      this.logger.error(`Failed to queue email verification: ${err.message}`);
      return "not_sent";
    }
  }

  /**
   * Preview an invite code — returns invite details or {valid:false, reason}.
   * @Public() endpoint — no auth required.
   */
  async getInvitePreview(code: string): Promise<object> {
    const { data: invite, error } = await this.databaseService.supabase
      .from("organization_invites")
      .select(
        `
        id, role, expires_at, used_at,
        organizations ( name ),
        restaurants ( name, city ),
        users!invited_by ( name )
      `,
      )
      .eq("code", code.toUpperCase())
      .maybeSingle();

    if (error) {
      // supabase-js RESOLVES `{ data, error }`; it does not throw. Without this
      // branch a failed read arrives as `invite: null` and is answered
      // `not_found`, which the invite page renders as "This invite has
      // expired". The database's own words stay in the log: this is public.
      this.logger.error(`Invite preview read failed: ${error.message}`);
      throw new ServiceUnavailableException(
        "Could not read this invite right now. Please try again.",
      );
    }

    if (!invite) return { valid: false, reason: "not_found" };
    if (invite.used_at) return { valid: false, reason: "used" };
    if (new Date(invite.expires_at) < new Date())
      return { valid: false, reason: "expired" };

    return {
      valid: true,
      organization: (invite.organizations as any)?.name,
      restaurant: (invite.restaurants as any)?.name,
      city: (invite.restaurants as any)?.city,
      inviter: (invite.users as any)?.name,
      role: invite.role,
    };
  }

  /**
   * The inviter's role in this house, read as `generateInvite` has always read
   * it (see the comment there): the active access row decides when it exists;
   * with none, a `users` row naming this house is read at `users.role ||
   * "staff"`; anything else is null. Either read failing is a 503.
   * `generateInvite` keeps its own copy of the read, word for word, because
   * ADR-0147-INVITE-ROLE-CEILING and ADR-0162-ONE-GRANT-RULE-BOTH-DOORS pin
   * that text inside it; change both together.
   */
  private async inviterRoleIn(
    userId: string,
    restaurantId: string,
  ): Promise<string | null> {
    const { data: inviterAccess, error: accessError } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("role")
        .eq("user_id", userId)
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true)
        .maybeSingle();
    if (accessError) {
      throw new ServiceUnavailableException(
        "Could not read your role in this house, so no invite was made.",
      );
    }

    let inviterRole: string | null;
    if (inviterAccess) {
      inviterRole = inviterAccess.role ?? null;
    } else {
      const { data: inviter, error: inviterError } =
        await this.databaseService.supabase
          .from("users")
          .select("restaurant_id, role")
          .eq("user_id", userId)
          .maybeSingle();
      if (inviterError) {
        throw new ServiceUnavailableException(
          "Could not read your role in this house, so no invite was made.",
        );
      }
      inviterRole =
        inviter && inviter.restaurant_id === restaurantId
          ? inviter.role || "staff"
          : null;
    }
    return inviterRole;
  }

  /**
   * `POST /auth/invite/batch` (onboarding-r113-g2): bring several people from
   * /house at once, 1 to 20 lines, each `{ email?, role }`.
   *
   * The house is checked against the caller's membership first, exactly as
   * `generateInvite` reads it: no role in this house refuses the whole batch
   * (403) before anything is written. ADR 0162 then applies PER LINE: every
   * line is minted by `generateInvite`, whose own check refuses a role the
   * caller may not grant; that line answers "refused" with its words and the
   * other lines still go. Each line gets its own outcome.
   * A duplicate address in one batch is sent once (the later line says which
   * invited line it repeats; a line that was refused or failed repeats nothing); an address that is already an active member of this
   * house is reported, not invited. Mail allowances and the single-use link
   * are `generateInvite`'s, unchanged.
   */
  async generateInviteBatch(
    userId: string,
    restaurantId: string,
    people: Array<{ email?: string | null; role: string }>,
  ): Promise<{ results: InviteBatchOutcome[] }> {
    if (!Array.isArray(people) || people.length < 1 || people.length > 20) {
      throw new BadRequestException("Invite 1 to 20 people at a time.");
    }
    const inviterRole = await this.inviterRoleIn(userId, restaurantId);
    if (inviterRole === null) {
      throw new ForbiddenException(
        "Only an owner or a manager of this house can invite someone.",
      );
    }
    const members = await this.memberEmailsOf(restaurantId);

    const firstLineOf = new Map<string, number>();
    const results: InviteBatchOutcome[] = [];
    for (let line = 0; line < people.length; line++) {
      const person = people[line] ?? ({} as { role: string });
      const email = normalizeEmail(person.email ?? undefined) || null;
      if (email !== null) {
        const first = firstLineOf.get(email);
        if (first !== undefined) {
          results.push({ line, email, status: "duplicate", sameAsLine: first });
          continue;
        }
      }
      if (email !== null && members.has(email)) {
        results.push({ line, email, status: "already_member" });
        continue;
      }
      try {
        const minted = (await this.generateInvite(userId, restaurantId, {
          restaurantId,
          role: person.role,
          ...(email !== null ? { targetEmail: email } : {}),
        })) as {
          code: string;
          inviteUrl: string;
          expiresAt: string;
          invitationEmail: unknown;
        };
        // Only an invite that was made can be repeated: a refused or failed
        // first line leaves the address free for the next one.
        if (email !== null) firstLineOf.set(email, line);
        results.push({
          line,
          email,
          status: "invited",
          code: minted.code,
          inviteUrl: minted.inviteUrl,
          expiresAt: minted.expiresAt,
          invitationEmail: minted.invitationEmail,
        });
      } catch (e: any) {
        results.push({
          line,
          email,
          status: e instanceof ForbiddenException ? "refused" : "failed",
          reason:
            typeof e?.message === "string" && e.message
              ? e.message
              : "This invite was not made.",
        });
      }
    }
    return { results };
  }

  /**
   * The addresses of this house's active members: an active access row, or a
   * `users` row naming the house (the setup-era fallback `inviterRoleIn` also
   * reads). A failed read refuses the batch, so nobody already in the house
   * is sent a second way in by mistake.
   */
  private async memberEmailsOf(restaurantId: string): Promise<Set<string>> {
    const unread = () =>
      new ServiceUnavailableException(
        "Could not read who is already in this house, so no invite was made.",
      );
    const db = this.databaseService.supabase;
    const { data: access, error: accessError } = await db
      .from("user_restaurant_access")
      .select("user_id")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true);
    if (accessError) throw unread();
    const { data: setupEra, error: setupError } = await db
      .from("users")
      .select("email")
      .eq("restaurant_id", restaurantId);
    if (setupError) throw unread();
    const ids = [
      ...new Set((access ?? []).map((r: any) => r.user_id).filter(Boolean)),
    ];
    const emails = new Set<string>();
    for (const u of setupEra ?? []) {
      const e = normalizeEmail(u?.email ?? undefined);
      if (e) emails.add(e);
    }
    if (ids.length > 0) {
      const { data: rows, error } = await db
        .from("users")
        .select("email")
        .in("user_id", ids);
      if (error) throw unread();
      for (const u of rows ?? []) {
        const e = normalizeEmail(u?.email ?? undefined);
        if (e) emails.add(e);
      }
    }
    return emails;
  }

  /**
   * Generate an invite code for a restaurant. An owner of the house may invite
   * any role, a manager a manager or staff, staff nobody (ADR 0162).
   * Produces 8-char code from unambiguous charset (no 0/O/1/I).
   */
  async generateInvite(
    userId: string,
    restaurantId: string,
    dto: InviteDto,
  ): Promise<object> {
    // The inviter's role IN THIS HOUSE, read exactly as
    // `MembersService.assertMembership` reads it (`members.service.ts`): an
    // active access row here decides, and its role is the answer (a NULL role
    // grants nothing); with no row, a `users` row whose `restaurant_id` names
    // this house is read at `users.role || "staff"`; anything else grants
    // nothing. One named difference: `assertMembership` discards both reads'
    // errors, so a failed read looks like "no row"; here either answers 503.
    //
    // `RolesGuard` let the caller through on `users.role`: `JwtStrategy.validate`
    // sets `role: user.role ?? payload.role` from an unscoped `users` read
    // (`validateJwtPayload`), and that column is GLOBAL, one value for every
    // house the person belongs to. [Since PR #393's sixth round the guard reads
    // the role in the house the TOKEN names (`validateJwtPayload`); this read
    // still decides, for the house the BODY names.] The body names the house. So the guard
    // proves nothing about this house, and nothing here compared the role
    // granted with the inviter's own: a manager could mint an owner's invite
    // (v3.0-TECH-DEBT 44.1h, closed 2026-09-18).
    //
    // The `users`-row read stays. Production, read-only 2026-09-18: one manager,
    // created 2026-05-09 with `users.restaurant_id` naming a house created the
    // same day, has never had an access row for it; they are a setup-era member
    // of that house, not someone who left it. Dropping the read would lock them
    // out of inviting there while `assertMembership` still admits them. Who may
    // grant what is ADR 0162 (`role-grant.ts`), and it caps both reads.
    // Migration 20260918153000 writes that manager's access row (the founder's
    // answer B, 2026-09-18). Once it is applied in production this read can
    // retire in a follow-up, with the same fallback in `assertMembership`,
    // `resolveRestaurantRole` and `assertAccess` (v3.0-TECH-DEBT 44.1i); not
    // before, or that manager loses the house.
    const { data: inviterAccess, error: accessError } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("role")
        .eq("user_id", userId)
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true)
        .maybeSingle();
    if (accessError) {
      throw new ServiceUnavailableException(
        "Could not read your role in this house, so no invite was made.",
      );
    }

    let inviterRole: string | null;
    if (inviterAccess) {
      inviterRole = inviterAccess.role ?? null;
    } else {
      const { data: inviter, error: inviterError } =
        await this.databaseService.supabase
          .from("users")
          .select("restaurant_id, role")
          .eq("user_id", userId)
          .maybeSingle();
      if (inviterError) {
        throw new ServiceUnavailableException(
          "Could not read your role in this house, so no invite was made.",
        );
      }
      inviterRole =
        inviter && inviter.restaurant_id === restaurantId
          ? inviter.role || "staff"
          : null;
    }

    const grantedRole = dto.role || "manager";
    const refusal = grantRefusal(inviterRole, grantedRole, "invite");
    if (refusal) {
      throw new ForbiddenException(refusal);
    }

    const { data: restaurant } = await this.databaseService.supabase
      .from("restaurants")
      .select("organization_id")
      .eq("id", restaurantId)
      .maybeSingle();
    if (!restaurant?.organization_id) {
      throw new BadRequestException(
        "Restaurant has no organization. Complete registration first.",
      );
    }

    const CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code: string;
    let attempts = 0;
    do {
      // crypto.randomInt, not randomBytes(...) % CHARSET.length.
      //
      // The modulo version is unbiased *only* because CHARSET happens to be
      // 32 characters and 256 divides evenly by 32. That is a property of the
      // string literal above, not of the code: drop one ambiguous character
      // from CHARSET — exactly the edit this "no confusable letters" alphabet
      // invites — and the first 256 % len values become more likely than the
      // rest, making organisation invite codes measurably easier to guess.
      // randomInt does rejection sampling internally, so uniformity no longer
      // depends on the alphabet length.
      code = Array.from(
        { length: 8 },
        () => CHARSET[crypto.randomInt(CHARSET.length)],
      ).join("");
      const { data: existing } = await this.databaseService.supabase
        .from("organization_invites")
        .select("id")
        .eq("code", code)
        .maybeSingle();
      if (!existing) break;
      attempts++;
    } while (attempts < 5);

    // The address this invite is for (ADR 0229 fork 7, item 72), and the
    // second secret that only the mail to that address will carry (fork 9,
    // item 77). Only the secret's hash is stored; the secret itself leaves
    // this function in the mail and nowhere else (not in the response, not in
    // a log). `emailed_at` is written with the row: it is this invite's claim
    // on the house's mail allowance, counted after the insert so that parallel
    // mints cannot all see room (`sendInviteEmail`).
    const targetEmail = normalizeEmail(dto.targetEmail) || null;
    const emailSecret = targetEmail ? newInviteEmailSecret() : null;
    const { data: invite, error } = await this.databaseService.supabase
      .from("organization_invites")
      .insert({
        organization_id: restaurant.organization_id,
        restaurant_id: restaurantId,
        code,
        invited_by: userId,
        role: grantedRole,
        target_email: targetEmail,
        email_secret_hash: emailSecret
          ? hashInviteEmailSecret(emailSecret)
          : null,
        emailed_at: targetEmail ? new Date().toISOString() : null,
      })
      .select("id, code, expires_at")
      .single();

    if (error || !invite)
      throw new BadRequestException("Failed to generate invite");

    // Create/update an ops profile so the invite shows on /team and claim can
    // back-fill user_id via invite_id (or email match).
    await this.ensureTeamMemberForInvite({
      restaurantId,
      inviteId: invite.id,
      email: dto.targetEmail ?? null,
      role: grantedRole,
    });

    // Mark team_member_invited=true in onboarding progress (fire-and-forget)
    this.databaseService.supabase
      .from("user_onboarding_progress")
      .update({ team_member_invited: true })
      .eq("restaurant_id", restaurantId)
      .then(({ error: onboardingErr }) => {
        if (onboardingErr)
          this.logger.warn(
            `onboarding progress team_member_invited update failed (non-fatal): ${onboardingErr.message}`,
          );
      });

    // FRONTEND_URL is a comma-separated CORS allow-list; canonicalOrigin()
    // takes only its first entry (template-config.ts).
    const inviteUrl = `${canonicalOrigin(this.configService.get("FRONTEND_URL")) || "https://mudavym.com"}/invite/${invite.code}`;

    const invitationEmail: InvitationEmailOutcome =
      targetEmail && emailSecret
        ? await this.sendInviteEmail({
            inviteId: invite.id,
            restaurantId,
            invitedBy: userId,
            to: targetEmail,
            url: `${inviteUrl}#k=${emailSecret}`,
            role: grantedRole,
            expiresAt: invite.expires_at,
          })
        : "no_address";

    return {
      code: invite.code,
      expiresAt: invite.expires_at,
      // The minter's link carries no secret: a join from it is unverified
      // (ADR 0229 fork 9, item 77).
      inviteUrl,
      invitationEmail,
    };
  }

  /**
   * Mail an invite to the address it was made for, with the link that carries
   * its second secret (ADR 0229 fork 9; the founder, 2026-09-27, item 77,
   * "Email invite + (c) interim (Recommended)").
   *
   * Rate-limited three ways, each over `INVITE_EMAIL_WINDOW_MS`: per house
   * (item 77, `INVITE_EMAILS_PER_HOUSE`), per minting person across all their
   * houses (`INVITE_EMAILS_PER_SENDER`) and per target address across all
   * houses (`INVITE_EMAILS_PER_ADDRESS`) -- the last two are ADR 0229 fork
   * 11 (the founder, 2026-09-28, item 83, "Per address + per sender"). Each
   * count is read AFTER this invite's own claim (`emailed_at`, written by the
   * insert), so parallel mints over a limit each see the others and none
   * squeezes past; the conservative direction (two at the edge may both
   * refuse) is accepted. A failed count read sends nothing (fails closed). A
   * refused or unread claim is released and the secret's hash cleared, so
   * that invite can never verify anyone, and a released claim no longer
   * counts against any of the three. A send that fails keeps its claim: a
   * mailer that is down does not refill the allowances.
   *
   * The invite itself is never undone here: its copied link still joins, as
   * an unverified account.
   */
  private async sendInviteEmail(params: {
    inviteId: string;
    restaurantId: string;
    invitedBy: string;
    to: string;
    url: string;
    role: string;
    expiresAt: string;
  }): Promise<InvitationEmailOutcome> {
    const release = async () => {
      const { error } = await this.databaseService.supabase
        .from("organization_invites")
        .update({ emailed_at: null, email_secret_hash: null })
        .eq("id", params.inviteId);
      if (error) {
        this.logger.error(
          `sendInviteEmail could not release invite ${params.inviteId}: ${error.message}`,
        );
      }
    };

    const since = new Date(Date.now() - INVITE_EMAIL_WINDOW_MS).toISOString();
    // House first (item 77), then the person, then the address (item 83).
    const limits: Array<{
      column: "restaurant_id" | "invited_by" | "target_email";
      value: string;
      cap: number;
      outcome: InvitationEmailOutcome;
      what: string;
    }> = [
      {
        column: "restaurant_id",
        value: params.restaurantId,
        cap: INVITE_EMAILS_PER_HOUSE,
        outcome: "rate_limited",
        what: `house ${params.restaurantId}`,
      },
      {
        column: "invited_by",
        value: params.invitedBy,
        cap: INVITE_EMAILS_PER_SENDER,
        outcome: "rate_limited_sender",
        what: `minter ${params.invitedBy}`,
      },
      {
        column: "target_email",
        value: params.to,
        cap: INVITE_EMAILS_PER_ADDRESS,
        outcome: "rate_limited_address",
        // Never the address itself in a log line.
        what: "the invite's address",
      },
    ];
    for (const limit of limits) {
      let claims: unknown = null;
      let countError: { message: string } | null = null;
      try {
        const read = await this.databaseService.supabase
          .from("organization_invites")
          .select("id")
          .eq(limit.column, limit.value)
          .gte("emailed_at", since)
          .limit(limit.cap + 1);
        claims = read.data;
        countError = read.error;
      } catch (err: any) {
        countError = { message: err?.message ?? String(err) };
      }
      if (countError || !Array.isArray(claims)) {
        this.logger.error(
          `sendInviteEmail could not count invite mails by ${limit.column}: ${countError?.message ?? "no rows"}`,
        );
        await release();
        return "not_sent";
      }
      if (claims.length > limit.cap) {
        this.logger.warn(
          `sendInviteEmail: ${limit.what} is past ${limit.cap} invite mails in the window; invite ${params.inviteId} not mailed`,
        );
        await release();
        return limit.outcome;
      }
    }

    try {
      const result = await this.gmailService.sendEmail({
        to: [params.to],
        subject: "You have been invited to a team on Mudavym",
        html: teamInviteEmailTemplate({
          inviteUrl: params.url,
          role: params.role,
          expiresAt: params.expiresAt,
        }),
      });
      if (!result.success) {
        this.logger.warn(
          `Invite ${params.inviteId} mail not delivered: ${result.error}`,
        );
        return "not_sent";
      }
      return "sent";
    } catch (err: any) {
      this.logger.warn(
        `Invite ${params.inviteId} mail failed: ${err?.message ?? err}`,
      );
      return "not_sent";
    }
  }

  /**
   * Ensure a team_members row exists for an invite so /team can show pending
   * staff and claim can set user_id via invite_id.
   */
  private async ensureTeamMemberForInvite(params: {
    restaurantId: string;
    inviteId: string;
    email: string | null;
    role: string;
  }): Promise<void> {
    try {
      const position =
        params.role === "owner"
          ? "Owner"
          : params.role === "manager"
            ? "Manager"
            : "Staff";
      if (params.email) {
        const { data: existing } = await this.databaseService.supabase
          .from("team_members")
          .select("id, invite_id, user_id")
          .eq("restaurant_id", params.restaurantId)
          .ilike("email", params.email)
          .maybeSingle();
        if (existing) {
          if (!existing.user_id) {
            await this.databaseService.supabase
              .from("team_members")
              .update({
                invite_id: params.inviteId,
                updated_at: new Date().toISOString(),
              })
              .eq("id", existing.id);
          }
          return;
        }
        await this.databaseService.supabase.from("team_members").insert({
          restaurant_id: params.restaurantId,
          invite_id: params.inviteId,
          email: params.email,
          display_name: params.email.split("@")[0] || "Invited member",
          position,
          employment_type: "full_time",
          status: "active",
        });
        return;
      }
      // No email — still create a placeholder pending invite row.
      await this.databaseService.supabase.from("team_members").insert({
        restaurant_id: params.restaurantId,
        invite_id: params.inviteId,
        display_name: `Pending ${position.toLowerCase()}`,
        position,
        employment_type: "full_time",
        status: "active",
      });
    } catch (e: any) {
      this.logger.warn(
        `ensureTeamMemberForInvite failed (non-fatal): ${e?.message}`,
      );
    }
  }

  /**
   * After invite accept: link or create team_members with user_id, clear invite_id.
   */
  private async claimTeamMemberFromInvite(params: {
    restaurantId: string;
    inviteId: string;
    userId: string;
    email?: string | null;
    name?: string | null;
    role: string;
  }): Promise<void> {
    try {
      // Prefer invite_id match, then email match within tenant.
      let memberId: string | null = null;
      const { data: byInvite } = await this.databaseService.supabase
        .from("team_members")
        .select("id")
        .eq("restaurant_id", params.restaurantId)
        .eq("invite_id", params.inviteId)
        .maybeSingle();
      if (byInvite) memberId = byInvite.id;

      if (!memberId && params.email) {
        const { data: byEmail } = await this.databaseService.supabase
          .from("team_members")
          .select("id")
          .eq("restaurant_id", params.restaurantId)
          .ilike("email", params.email)
          .maybeSingle();
        if (byEmail) memberId = byEmail.id;
      }

      if (memberId) {
        await this.databaseService.supabase
          .from("team_members")
          .update({
            user_id: params.userId,
            invite_id: null,
            email: params.email ?? undefined,
            display_name: params.name || undefined,
            updated_at: new Date().toISOString(),
          })
          .eq("id", memberId)
          .eq("restaurant_id", params.restaurantId);
        return;
      }

      await this.databaseService.supabase.from("team_members").insert({
        restaurant_id: params.restaurantId,
        user_id: params.userId,
        invite_id: null,
        email: params.email ?? null,
        display_name: params.name || params.email || "Team member",
        position:
          params.role === "owner"
            ? "Owner"
            : params.role === "manager"
              ? "Manager"
              : "Staff",
        employment_type: "full_time",
        status: "active",
      });
    } catch (e: any) {
      this.logger.warn(
        `claimTeamMemberFromInvite failed (non-fatal): ${e?.message}`,
      );
    }
  }

  /**
   * Accept an invite as an already-authenticated user (no new account creation).
   */
  async acceptInviteAsExistingUser(
    userId: string,
    code: string,
  ): Promise<{ restaurant: string; role: string; restaurantId: string }> {
    const { data: actor, error: actorErr } = await this.databaseService.supabase
      .from("users")
      .select("email")
      .eq("user_id", userId)
      .maybeSingle();
    // A failed read used to fall through and spend the invite with no
    // `used_by_email` (QA round 11, R11-09's side note). Refuse before the
    // invite is touched.
    if (actorErr) {
      throw new ServiceUnavailableException(
        "Could not read your account. Nothing was done; try again.",
      );
    }

    const { data: invite, error: inviteErr } =
      await this.databaseService.supabase
        .from("organization_invites")
        .update({
          used_at: new Date().toISOString(),
          used_by_email: actor?.email ?? null,
        })
        .eq("code", code.toUpperCase())
        .is("used_at", null)
        .gt("expires_at", new Date().toISOString())
        .select(
          "id, organization_id, restaurant_id, role, invited_by, restaurants(name)",
        )
        .single();

    if (inviteErr || !invite) {
      throw new BadRequestException(
        "Invite code is invalid, expired, or already used",
      );
    }

    // ADR 0162's ceiling holds at acceptance, not only at the moment the
    // invite was minted (item 5, 2026-09-19; v3.0-TECH-DEBT probe P8): the
    // issuer may since have been removed from this house (which also expires
    // this invite outright via `cancelPendingInvitesFrom` — this is the
    // backstop for a demotion, which is not a removal, and for any race
    // between the two) or demoted below what they granted. An invite an
    // owner made while an owner does not keep an owner's reach once they are
    // a manager, or gone. Left consumed rather than given back: retrying
    // would only meet the same refusal again.
    const { data: issuerAccess, error: issuerErr } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("role")
        .eq("user_id", invite.invited_by)
        .eq("restaurant_id", invite.restaurant_id)
        .eq("is_active", true)
        .maybeSingle();
    if (issuerErr) {
      throw new ServiceUnavailableException(
        "Could not confirm this invite is still good. Nothing was done; try again.",
      );
    }
    const issuerRefusal = grantRefusal(
      roleInHouse(issuerAccess),
      invite.role,
      "invite",
    );
    if (issuerRefusal) {
      throw new BadRequestException(
        "This invite's issuer can no longer grant that role in this house. Ask them for a new invite.",
      );
    }

    const { data: existingAccess } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .select("id")
      .eq("user_id", userId)
      .eq("restaurant_id", invite.restaurant_id)
      .maybeSingle();

    if (existingAccess) {
      await this.databaseService.supabase
        .from("organization_invites")
        .update({ used_at: null, used_by_email: null })
        .eq("id", invite.id);
      // Names the house so the person lands in it: they are a member there
      // already, and the page used to leave them in whichever house they
      // had open.
      throw new ConflictException({
        message: "already_member",
        restaurantId: invite.restaurant_id,
      });
    }

    const { error: uraErr } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .insert({
        user_id: userId,
        restaurant_id: invite.restaurant_id,
        role: invite.role,
        invited_via: invite.id,
        is_active: true,
      });

    if (uraErr) {
      await this.databaseService.supabase
        .from("organization_invites")
        .update({ used_at: null, used_by_email: null })
        .eq("id", invite.id);
      throw new BadRequestException(
        "Failed to grant restaurant access: " + uraErr.message,
      );
    }

    // Insert-only, and never `owner` (organizations/org-role.ts, ADR 0164): a
    // house grant must not make anyone an owner of the organisation, nor stop
    // an existing owner being one.
    const { error: orgRowError } = await this.databaseService.supabase
      .from("organization_members")
      .upsert(
        {
          organization_id: invite.organization_id,
          user_id: userId,
          role: orgRoleForHouseGrant(invite.role),
          invited_via: invite.id,
        },
        ORG_ROW_INSERT_ONLY,
      );
    if (orgRowError) {
      // The house membership above is the grant; the organisation row only
      // lists the person there. Logged, not fatal: refusing now would leave an
      // accepted invite whose membership exists.
      this.logger.error(
        `acceptInviteAsExistingUser could not add ${userId} to organisation ` +
          `${invite.organization_id}: ${orgRowError.message}`,
      );
    }

    await this.claimTeamMemberFromInvite({
      restaurantId: invite.restaurant_id,
      inviteId: invite.id,
      userId,
      email: actor?.email ?? null,
      name: null,
      role: invite.role,
    });

    const restaurantName = (invite.restaurants as any)?.name ?? "restaurant";
    // `restaurantId` so the client can land the person in the house they just
    // joined (ADR 0164, R1): this route mints nothing, and the session still
    // names whatever house it named before.
    return {
      restaurant: restaurantName,
      role: invite.role,
      restaurantId: invite.restaurant_id,
    };
  }

  async getUserRoleAtRestaurant(
    userId: string,
    restaurantId: string,
  ): Promise<string | null> {
    const { data } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .select("role")
      .eq("user_id", userId)
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .maybeSingle();
    return data?.role ?? null;
  }

  /**
   * Path A: Join via invite code — atomically consumes invite and creates user.
   *
   * A NEW account is verified only when the address typed here is the address
   * the invite was made for (ADR 0229 fork 7; the founder, 2026-09-27, item
   * 72, "Bind invite to address (Recommended)"). An invite made with no
   * address, or a join with another address, creates the account unverified
   * and mails the verification link, like any registration. Until 2026-09-27
   * every new account made here was verified for whatever address was typed.
   *
   * A join whose address is not proved at this moment (that unverified new
   * account, or an existing account still unverified) gets its membership
   * HELD (ADR 0229 fork 13; the founder, 2026-09-28, item 82, "Hold until
   * accepted (Recommended)"): the access row is written inactive with
   * `held_since`, the new account's `users.restaurant_id` stays NULL (so the
   * legacy users-row fallback admits nothing), no organisation row and no
   * team claim are written, and the pair names no house. The person, once
   * proven, accepts it (`acceptHeldMembership`). `membershipHeld` says so.
   */
  async joinViaInvite(
    dto: JoinViaInviteDto,
  ): Promise<
    TokenPair & {
      membershipHeld: boolean;
      /** Set only when this join mailed a verification link. */
      verificationMail?: VerificationMail;
    }
  > {
    // One spelling of the address for every read and write below: the
    // spelling registerAccount stores and the emailed code looks up.
    const email = normalizeEmail(dto.email);
    const { data: invite, error: inviteErr } =
      await this.databaseService.supabase
        .from("organization_invites")
        .update({ used_at: new Date().toISOString(), used_by_email: email })
        .eq("code", dto.code.toUpperCase())
        .is("used_at", null)
        .gt("expires_at", new Date().toISOString())
        .select(
          "id, organization_id, restaurant_id, role, invited_by, target_email, email_secret_hash",
        )
        .single();

    if (inviteErr || !invite) {
      throw new BadRequestException(
        "Invite code is invalid, expired, or already used",
      );
    }

    // Same ceiling as `acceptInviteAsExistingUser` (item 5, 2026-09-19),
    // closed there but missed here: this is Path A, the OTHER door an invite
    // is accepted through (@Public, no JWT — the joiner has no session yet).
    // Without this check an issuer demoted or removed after minting still
    // grants exactly what the invite said, forever (up to its 7-day expiry),
    // because nothing before this re-read their CURRENT standing. Left
    // consumed on refusal rather than given back: retrying meets the same
    // refusal again.
    const { data: issuerAccess, error: issuerErr } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("role")
        .eq("user_id", invite.invited_by)
        .eq("restaurant_id", invite.restaurant_id)
        .eq("is_active", true)
        .maybeSingle();
    if (issuerErr) {
      throw new ServiceUnavailableException(
        "Could not confirm this invite is still good. Nothing was done; try again.",
      );
    }
    const issuerRefusal = grantRefusal(
      roleInHouse(issuerAccess),
      invite.role,
      "invite",
    );
    if (issuerRefusal) {
      // Left consumed, not given back — same as `acceptInviteAsExistingUser`
      // (auth.service.ts, above): retrying would only meet the same refusal
      // again, since the issuer's standing does not change by refusing.
      throw new BadRequestException(
        "This invite's issuer can no longer grant that role in this house. Ask them for a new invite.",
      );
    }

    const { data: existingUser } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("email", email)
      .maybeSingle();

    let user: any;
    // Whether the joining account's address is proved right now (fork 13).
    let addressProved: boolean;
    let verificationMail: VerificationMail | undefined;

    if (existingUser) {
      const { data: existingAccess } = await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("id")
        .eq("user_id", existingUser.user_id)
        .eq("restaurant_id", invite.restaurant_id)
        .maybeSingle();

      if (existingAccess) {
        await this.databaseService.supabase
          .from("organization_invites")
          .update({ used_at: null, used_by_email: null })
          .eq("id", invite.id);
        throw new ConflictException("already_member");
      }

      // ACCOUNT TAKEOVER, closed 2026-08-26.
      //
      // This branch used to run `user = existingUser` and fall straight through
      // to generateTokens() below. `JoinViaInviteDto` requires a password, but
      // it was consumed ONLY by the new-user branch — so when the email matched
      // an existing account, nothing verified anything, and the route (which is
      // @Public) returned a working token pair for that account.
      //
      // The attacker is not exotic: any invited staff member could enter the
      // owner's email instead of their own and walk away with the owner's
      // session. One unused invite code plus a known email address.
      //
      // Joining an ADDITIONAL restaurant with an existing account is a real
      // flow, so it is kept — it now costs the account's own password.
      //
      // An unproven password that has lapsed (ADR 0229 fork 8, item 73) opens
      // nothing here either: this is a password sign-in by another door.
      const passwordMatches =
        typeof existingUser.password_hash === "string" &&
        existingUser.password_hash.length > 0 &&
        (await bcrypt.compare(
          dto.password ?? "",
          existingUser.password_hash,
        )) &&
        !unprovenPasswordHasLapsed(existingUser, Date.now());

      if (!passwordMatches) {
        // QA round 11, R11-03: the invite was consumed above, before the
        // password was known to be wrong. Give it back, as the already_member
        // and failed-insert branches do, or one mistyped password -- or anyone
        // who holds the code and types a member's address -- spends a code
        // the invited person has not used yet.
        await this.databaseService.supabase
          .from("organization_invites")
          .update({ used_at: null, used_by_email: null })
          .eq("id", invite.id);
        // Deliberately identical to the credential error used elsewhere, and
        // deliberately NOT "that account exists, wrong password" — this is a
        // @Public route, so a distinguishable message would turn it into an
        // account-existence oracle for any invite holder.
        throw new UnauthorizedException("Invalid credentials");
      }

      user = existingUser;
      addressProved = existingUser.email_verified === true;
    } else {
      const passwordHash = await bcrypt.hash(dto.password, this.SALT_ROUNDS);
      // ADR 0229 fork 7, item 72, and fork 9, item 77: verified only when the
      // address is the one the invite was made for AND the join carries the
      // secret mailed to that address; otherwise the address is still
      // unproven (a copied link, a forwarded code, an invite never mailed).
      const addressProvedByInvite = inviteVerifiesAddress(
        {
          targetEmail: invite.target_email,
          emailSecretHash: invite.email_secret_hash,
        },
        { email, emailSecret: dto.emailSecret },
      );
      const { data: newUser, error: userErr } =
        await this.databaseService.supabase
          .from("users")
          .insert({
            email,
            password_hash: passwordHash,
            name: dto.name,
            // Fork 13: an unproven joiner's account names no house, or the
            // legacy users-row fallback (assertMembership, assertAccess, ...)
            // would admit it to the house its held row does not.
            restaurant_id: addressProvedByInvite ? invite.restaurant_id : null,
            role: invite.role,
            email_verified: addressProvedByInvite,
          })
          .select()
          .single();

      if (userErr || !newUser) {
        await this.databaseService.supabase
          .from("organization_invites")
          .update({ used_at: null, used_by_email: null })
          .eq("id", invite.id);
        throw new BadRequestException(
          "User creation failed: " + userErr?.message,
        );
      }
      user = newUser;
      addressProved = addressProvedByInvite;
      if (!addressProvedByInvite) {
        // The person proves the address once, as every registrant does. The
        // result is awaited and answered, so the page can say a mail that did
        // not leave (a failed send never fails the join).
        verificationMail = await this.queueEmailVerification(
          user.user_id,
          email,
        );
      }
    }

    const held = membershipIsHeld(addressProved);
    const { error: uraErr } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .insert({
        user_id: user.user_id,
        restaurant_id: invite.restaurant_id,
        role: invite.role,
        invited_via: invite.id,
        is_active: !held,
        held_since: held ? new Date().toISOString() : null,
      });

    if (uraErr) {
      await this.databaseService.supabase
        .from("organization_invites")
        .update({ used_at: null, used_by_email: null })
        .eq("id", invite.id);
      throw new BadRequestException(
        "Failed to grant restaurant access: " + uraErr.message,
      );
    }

    if (held) {
      // Fork 13: nothing else is granted until the proven person accepts;
      // `acceptHeldMembership` writes the organisation row and the team claim
      // then. The session names no house.
      this.logger.log(
        `joinViaInvite: ${user.user_id} joined ${invite.restaurant_id} before ` +
          "proving the address; the membership is held until accepted",
      );
      const pair = await this.generateTokens(user, false, null, signedInNow());
      return { ...pair, membershipHeld: true, verificationMail };
    }

    // Insert-only, and never `owner` (organizations/org-role.ts, ADR 0164).
    const { error: orgRowError } = await this.databaseService.supabase
      .from("organization_members")
      .upsert(
        {
          organization_id: invite.organization_id,
          user_id: user.user_id,
          role: orgRoleForHouseGrant(invite.role),
          invited_via: invite.id,
        },
        ORG_ROW_INSERT_ONLY,
      );
    if (orgRowError) {
      this.logger.error(
        `joinViaInvite could not add ${user.user_id} to organisation ` +
          `${invite.organization_id}: ${orgRowError.message}`,
      );
    }

    await this.claimTeamMemberFromInvite({
      restaurantId: invite.restaurant_id,
      inviteId: invite.id,
      userId: user.user_id,
      email,
      name: dto.name ?? user.name ?? null,
      role: invite.role,
    });

    // Joining lands in the house the invite names (ADR 0164, R1).
    const pair = await this.generateTokens(
      user,
      false,
      invite.restaurant_id,
      signedInNow(),
    );
    return { ...pair, membershipHeld: false, verificationMail };
  }

  /**
   * The memberships waiting for this person to accept (ADR 0229 fork 13; the
   * founder, 2026-09-28, item 82, "Hold until accepted (Recommended)"): their
   * held `user_restaurant_access` rows, with the house's name and city, as
   * the chooser shows a house. A failed read is a 503, never an empty list.
   */
  async heldMemberships(userId: string): Promise<HeldMembership[]> {
    const { data: rows, error } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .select("id, restaurant_id, role, held_since")
      .eq("user_id", userId)
      .eq("is_active", false)
      .not("held_since", "is", null);
    if (error) {
      this.logger.error(
        `heldMemberships could not read ${userId}'s held memberships: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not read your houses. Nothing was done; try again.",
      );
    }
    const held = (rows ?? []).filter(
      (r: { restaurant_id?: unknown }) => typeof r.restaurant_id === "string",
    );
    if (held.length === 0) return [];
    const { data: restaurants, error: restaurantsError } =
      await this.databaseService.supabase
        .from("restaurants")
        .select("id, name, city")
        .in(
          "id",
          held.map((r: { restaurant_id: string }) => r.restaurant_id),
        );
    if (restaurantsError) {
      this.logger.error(
        `heldMemberships could not read house names for ${userId}: ${restaurantsError.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not read your houses. Nothing was done; try again.",
      );
    }
    const byId = new Map(
      (restaurants ?? []).map(
        (r: { id: string; name?: string | null; city?: string | null }) => [
          r.id,
          r,
        ],
      ),
    );
    return held
      .filter((r: { restaurant_id: string }) => byId.has(r.restaurant_id))
      .map((r: { id: string; restaurant_id: string; role?: string | null }) => {
        const house = byId.get(r.restaurant_id)!;
        return {
          membershipId: r.id,
          id: r.restaurant_id,
          name: house.name ?? "",
          city: house.city ?? null,
          role: roleWord(r.role),
        };
      })
      .sort((a: HeldMembership, b: HeldMembership) =>
        a.name.localeCompare(b.name),
      );
  }

  /**
   * Accept a held membership (ADR 0229 fork 13, item 82): the person, with a
   * VERIFIED session (JwtAuthGuard refuses an unverified one; the row is
   * re-read here too), turns the held row into an ordinary active
   * membership. The issuer must still be able to grant that role in that
   * house (ADR 0162's ceiling holds at acceptance, as in
   * `acceptInviteAsExistingUser`), read through the invite the row was
   * granted by; an invite that can no longer be read refuses. The row
   * changes in ONE compare-and-set (`is_active = false` and `held_since` set
   * -> active, `held_since` NULL); the organisation row and the team claim
   * the join skipped are written after it, and the account's
   * `users.restaurant_id` is pointed at the house only when it names none.
   * Nothing is ever deleted; a refusal leaves the row held.
   */
  async acceptHeldMembership(
    userId: string,
    membershipId: string,
  ): Promise<{ restaurantId: string; role: string }> {
    const { data: account, error: accountErr } =
      await this.databaseService.supabase
        .from("users")
        .select("user_id, email, name, email_verified, restaurant_id")
        .eq("user_id", userId)
        .maybeSingle();
    if (accountErr || !account) {
      throw new ServiceUnavailableException(
        "Could not read your account. Nothing was done; try again.",
      );
    }
    if (account.email_verified !== true) {
      throw new ForbiddenException({
        message: "Verify your email address before joining a house.",
        code: "EMAIL_NOT_VERIFIED",
      });
    }

    const { data: row, error: rowErr } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .select("id, restaurant_id, role, invited_via, is_active, held_since")
      .eq("id", membershipId)
      .eq("user_id", userId)
      .maybeSingle();
    if (rowErr) {
      throw new ServiceUnavailableException(
        "Could not read that invitation. Nothing was done; try again.",
      );
    }
    if (!row || row.is_active === true || row.held_since == null) {
      throw new NotFoundException("Nothing is waiting for you in that house.");
    }
    const restaurantId: string = row.restaurant_id;

    let invite: {
      id: string;
      organization_id: string | null;
      invited_by: string | null;
    } | null = null;
    if (typeof row.invited_via === "string") {
      const { data, error } = await this.databaseService.supabase
        .from("organization_invites")
        .select("id, organization_id, invited_by")
        .eq("id", row.invited_via)
        .maybeSingle();
      if (error) {
        throw new ServiceUnavailableException(
          "Could not confirm this invite is still good. Nothing was done; try again.",
        );
      }
      invite = data ?? null;
    }
    if (!invite || typeof invite.invited_by !== "string") {
      throw new BadRequestException(
        "This invitation can no longer be confirmed. Ask the house for a new invite.",
      );
    }
    const { data: issuerAccess, error: issuerErr } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("role")
        .eq("user_id", invite.invited_by)
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true)
        .maybeSingle();
    if (issuerErr) {
      throw new ServiceUnavailableException(
        "Could not confirm this invite is still good. Nothing was done; try again.",
      );
    }
    if (grantRefusal(roleInHouse(issuerAccess), row.role, "invite")) {
      throw new BadRequestException(
        "This invite's issuer can no longer grant that role in this house. Ask them for a new invite.",
      );
    }

    const { data: written, error: writeErr } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .update({
          is_active: true,
          held_since: null,
          valid_from: new Date().toISOString(),
        })
        .eq("id", row.id)
        .eq("is_active", false)
        .not("held_since", "is", null)
        .select("id")
        .maybeSingle();
    if (writeErr) {
      this.logger.error(
        `acceptHeldMembership could not activate ${userId} in ${restaurantId}: ${writeErr.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not join that house right now. Nothing was done; try again.",
      );
    }
    if (!written) {
      throw new ConflictException("That invitation was already answered.");
    }

    if (!account.restaurant_id) {
      const { error } = await this.databaseService.supabase
        .from("users")
        .update({ restaurant_id: restaurantId })
        .eq("user_id", userId)
        .is("restaurant_id", null);
      if (error) {
        this.logger.warn(
          `acceptHeldMembership could not point ${userId}'s account at ${restaurantId} (non-fatal): ${error.message}`,
        );
      }
    }

    if (invite.organization_id) {
      // Insert-only, and never `owner` (organizations/org-role.ts, ADR 0164).
      const { error: orgRowError } = await this.databaseService.supabase
        .from("organization_members")
        .upsert(
          {
            organization_id: invite.organization_id,
            user_id: userId,
            role: orgRoleForHouseGrant(row.role),
            invited_via: invite.id,
          },
          ORG_ROW_INSERT_ONLY,
        );
      if (orgRowError) {
        this.logger.error(
          `acceptHeldMembership could not add ${userId} to organisation ` +
            `${invite.organization_id}: ${orgRowError.message}`,
        );
      }
    }

    await this.claimTeamMemberFromInvite({
      restaurantId,
      inviteId: invite.id,
      userId,
      email: account.email ?? null,
      name: account.name ?? null,
      role: row.role,
    });

    this.logger.log(
      `acceptHeldMembership: ${userId} accepted the held membership in ${restaurantId}`,
    );
    return { restaurantId, role: row.role };
  }

  /**
   * Verify email using the token from the verification email.
   * Returns a new token pair with emailVerified: true in the payload.
   *
   * The link verifies only for a caller signed in to the account it was sent
   * for (ADR 0229 fork 12; the founder, 2026-09-28, item 81, "Link needs
   * sign-in (Recommended)"): `callerUserId` is the session's user
   * (`JwtAuthGuard`, which also proves the session is live). A link proves
   * the mailbox, not who chose the password, so on its own it would verify a
   * stranger's password the moment the real owner clicked. Needing both the
   * session (the password) and the mailbox closes that: someone holding only
   * the mailbox is sent to the emailed code, which verifies the address and,
   * by fork 6, removes a password nobody proved and ends its sessions. No
   * session: 401 `SIGN_IN_TO_VERIFY`. Another account's session: 403
   * `LINK_FOR_ANOTHER_ACCOUNT`, before anything about the link is said. In
   * both the link is not spent.
   */
  async verifyEmail(
    token: string,
    callerUserId: string | null,
    sessionHouse: string | null = null,
  ): Promise<TokenPair> {
    if (!callerUserId) {
      throw new UnauthorizedException({
        message:
          "Sign in to finish verifying. If this account's password is not yours, sign in with a code emailed to this address instead.",
        code: "SIGN_IN_TO_VERIFY",
      });
    }
    const { data: verif, error: verifError } =
      await this.databaseService.supabase
        .from("email_verifications")
        .select("id, expires_at, verified_at, user_id, email")
        .eq("token", token)
        .maybeSingle();

    if (verifError) {
      // A failed read is not an invalid link. Before this branch the database
      // being down answered 400 "Invalid verification token". VerifyEmailDto
      // guarantees `token` is UUID-shaped, so a malformed token can no longer
      // be what raised this error.
      this.logger.error(
        `Email verification lookup failed: ${verifError.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not check this verification link right now. Please try again.",
      );
    }

    if (!verif) throw new BadRequestException("Invalid verification token");
    if (verif.user_id !== callerUserId) {
      throw new ForbiddenException({
        message:
          "This link is for a different account. Sign out, then sign in to the account it was sent to, or sign in with a code emailed to that address.",
        code: "LINK_FOR_ANOTHER_ACCOUNT",
      });
    }
    if (verif.verified_at)
      throw new BadRequestException("Email already verified");
    if (new Date(verif.expires_at) < new Date()) {
      throw new BadRequestException(
        "Verification token expired. Please resend.",
      );
    }

    // Second argument: the address an emailed CODE proved (the code path's, not
    // a link's). The link's own address is the third.
    const user = await this.verifyEmailProvedByLink(
      verif.user_id,
      null,
      typeof verif.email === "string" ? verif.email : null,
    );

    await this.databaseService.supabase
      .from("email_verifications")
      .update({ verified_at: new Date().toISOString() })
      .eq("id", verif.id);

    // The house the session names, else the one the person signed up into;
    // membership-checked like every other mint (ADR 0164), so a held
    // membership (fork 13) names nothing.
    return this.generateTokens(
      user,
      false,
      sessionHouse ?? user.restaurant_id ?? null,
    );
  }

  /**
   * Verify email with the six-digit code from the verification mail
   * (onboarding OB-3; founder /goal 2026-11-07, proposal §4 F3). The same
   * proof as the link, typed instead of clicked, so it works on any device
   * where the person is signed in -- not only in the browser that opens the
   * mail.
   *
   * Signed-in only, exactly like the link (ADR 0229 fork 12, item 81): the
   * code proves the mailbox, the session proves the password, and verifying
   * takes both. The code is checked against the account's OWN address, read
   * from the row now (`SignInCodesService.verifyEmailCode`), never one from
   * the body, so a code mailed to any other address -- another account's, or
   * one this account has moved away from -- is refused. It has every rule a
   * sign-in code has: ten minutes, single use, five tries and then dead, and
   * the per-address daily lock shared with sign-in and step-up codes.
   *
   * A right code then verifies through the link's own compare-and-set
   * (`verifyEmailProvedByLink`), pinned to the address the code proved, so the
   * password rules are the link's (kept inside the seven days, removed once
   * lapsed), and the open links are marked used.
   */
  async verifyEmailWithCode(
    code: string,
    callerUserId: string | null,
    sessionHouse: string | null = null,
  ): Promise<TokenPair> {
    if (!callerUserId) {
      throw new UnauthorizedException({
        message:
          "Sign in to finish verifying. If this account's password is not yours, sign in with a code emailed to this address instead.",
        code: "SIGN_IN_TO_VERIFY",
      });
    }
    let user: any;
    try {
      const proved = await this.verifyCodes.verifyEmailCode(
        callerUserId,
        code,
      );
      user = await this.verifyEmailProvedByLink(callerUserId, proved);
    } catch (err) {
      throw codedCodeRefusal(err);
    }

    // The link in the same mail now has nothing left to prove. Best effort:
    // the account is verified either way, and a later click is answered
    // "Email already verified" by the row it reads.
    const { error: linkError } = await this.databaseService.supabase
      .from("email_verifications")
      .update({ verified_at: new Date().toISOString() })
      .eq("user_id", callerUserId)
      .is("verified_at", null);
    if (linkError) {
      this.logger.warn(
        `Verified ${callerUserId} by code; its open links were not marked used: ${linkError.message}`,
      );
    }

    return this.generateTokens(
      user,
      false,
      sessionHouse ?? user.restaurant_id ?? null,
    );
  }

  /**
   * The verification link proves the mailbox, and verifies the account.
   *
   * Inside the seven days (ADR 0229 fork 8) the password on the account is
   * kept: the link is how a real registrant proves the address their password
   * was set for (Firebase and Auth0 keep it too). Since fork 12 (item 81) the
   * caller must be signed in to this account (`verifyEmail`), so the password
   * kept is one the caller holds; a stranger's password can no longer be kept
   * by the real owner's click, because the owner has no session to click with.
   *
   * Once that password has LAPSED (item 73: "after 7 days unverified the
   * unproven password cannot sign in (code sign-in still works, fork 6 handles
   * it)"), a link must not bring it back: the address being proved now does
   * not prove who chose the password. So a link that verifies an account whose
   * unproven password has lapsed does what fork 6 does for a code, in ONE
   * compare-and-set: verified, `password_hash` null, `session_version + 1` (so
   * every refresh token fork 10 refused stays refused, ADR 0225), sockets
   * closed, the address told. Without this, one click on a link the stranger
   * requested undid items 73 and 78 at once (the ADR 0090 audit of PR #479 at
   * 09b712d29).
   *
   * Both writes are compare-and-set on `email_verified = false`, the session
   * version and the address read just before, so a code, a reset, an address
   * move or another click racing this one makes it miss and re-read (three
   * tries). A row already
   * verified is returned as it is. A failed write verifies nothing: 503, and
   * the link is not spent.
   *
   * `provedEmail` (the emailed code, OB-3): the address the code was checked
   * against. A row that has moved to another address verifies nothing (400,
   * the code's own refusal): the code proved the old mailbox, not the current
   * one. The address is compared on the row just read; the write's
   * compare-and-set stays on `email_verified` and the session version only
   * (the text ADR 0229 fork 8's claim pins).
   */
  private async verifyEmailProvedByLink(
    userId: string,
    // The address an emailed code proved (the code path passes it; a link
    // has none). The link's own address is the THIRD argument, so it can
    // never be read as a proved address.
    provedEmail: string | null = null,
    // The address the LINK was mailed to.
    linkEmail: string | null = null,
  ): Promise<any> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: row, error: readErr } = await this.databaseService.supabase
        .from("users")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();
      if (readErr) {
        this.logger.error(
          `Email verification could not read ${userId}: ${readErr.message}`,
        );
        throw new ServiceUnavailableException(
          "Could not check this verification link right now. Please try again.",
        );
      }
      if (!row) throw new BadRequestException("User not found");
      // A link proves the mailbox it was mailed to. When the account has
      // moved to another address since (changeUnverifiedEmail), a link for
      // the old one proves nothing about the new one, even if it was
      // inserted after the move voided the rows (a resend racing the move).
      if (
        linkEmail !== null &&
        String(row.email ?? "").trim().toLowerCase() !==
          linkEmail.trim().toLowerCase()
      ) {
        throw new BadRequestException({
          message:
            "This link was sent to an address this account no longer uses. Use the newest email we sent.",
          code: "LINK_FOR_OLD_ADDRESS",
        });
      }
      if (row.email_verified === true) return row;

      const lapsed =
        holdsUnprovenPassword(row) &&
        unprovenPasswordHasLapsed(row, Date.now());
      const from = sessionVersionOf(row);
      if (provedEmail !== null && normalizeEmail(row.email) !== provedEmail) {
        throw new BadRequestException(CODE_REFUSAL);
      }
      const { data: written, error } = await this.databaseService.supabase
        .from("users")
        .update(
          lapsed
            ? {
                email_verified: true,
                password_hash: null,
                session_version: from + 1,
              }
            : { email_verified: true },
        )
        .eq("user_id", userId)
        .eq("email_verified", false)
        .eq("session_version", from)
        .eq("email", row.email)
        .select("*")
        .maybeSingle();
      if (error) {
        this.logger.error(
          `Email verification could not mark ${userId} verified: ${error.message}`,
        );
        throw new ServiceUnavailableException(
          "Could not check this verification link right now. Please try again.",
        );
      }
      if (!written) continue; // the row moved between the read and the write
      if (lapsed) {
        this.websocketGateway?.endStaleSessions(
          userId,
          sessionVersionOf(written),
        );
        this.logger.log(
          `Email verified by a link after the unproven password lapsed: ${userId}; ` +
            "the password was removed and every earlier session ended",
        );
        await this.mailUnprovenPasswordRemoved(written, "link");
      }
      return written;
    }
    this.logger.error(
      `Email verification could not mark ${userId} verified: the row kept moving`,
    );
    throw new ServiceUnavailableException(
      "Could not check this verification link right now. Please try again.",
    );
  }

  /**
   * Resend verification email — rate-limited to 1 per minute via resend_count.
   *
   * A missing `email_verifications` row means "never issued", not "not
   * allowed". This used to throw `No pending verification found`, which made
   * the endpoint refuse exactly the accounts that most needed it: anyone whose
   * row was never created, was pruned, or predates the verification flow.
   *
   * That became a lockout the moment enforcement went live (ADR 0023). The
   * gate bounces an unverified user to `/verify-email`, whose only control is
   * this endpoint — so for an account with no row, every door was shut at
   * once. Measured on production 2026-08-26: of three unverified accounts, two
   * had no row and could not have got back in.
   */
  async resendVerification(
    userId: string,
    email: string,
    devBypassSession = false,
  ): Promise<VerificationResend> {
    // ADR 0229 fork 12 (item 81): a resend honours the fork 8 lapse, as a
    // refresh does (fork 10). Past the seven days an unproven password opens
    // nothing, and the session that password opened asks for no more links:
    // the same refusal `refreshAccessToken` gives, so the person signs in by
    // emailed code (fork 6). Read from the row, never the token.
    const { data: account, error: accountErr } =
      await this.databaseService.supabase
        .from("users")
        .select("email_verified, password_hash, created_at")
        .eq("user_id", userId)
        .maybeSingle();
    if (accountErr || !account) {
      this.logger.error(
        `resendVerification could not read ${userId}: ${accountErr?.message ?? "no row"}`,
      );
      throw new ServiceUnavailableException(
        "Could not send a verification email right now. Please try again.",
      );
    }
    if (
      !devBypassSession &&
      holdsUnprovenPassword(account) &&
      unprovenPasswordHasLapsed(account, Date.now())
    ) {
      throw new UnauthorizedException({
        message:
          "This session was signed out because its password was never confirmed. Sign in with a code emailed to you.",
        code: SESSION_ENDED,
      });
    }
    // A verified address gets no new code (walk 2026-11-11): a resend that
    // landed 18 ms after a code verified minted and mailed a fresh code to an
    // account that needed none. The row says verified, so nothing is sent.
    // The lockout shape above (every email_verifications row used, the
    // account still unverified) reads `false` here and keeps its send.
    if (account.email_verified === true) {
      throw new ConflictException({
        message: ALREADY_VERIFIED_SENTENCE,
        code: "ALREADY_VERIFIED",
      });
    }

    const { data: verif } = await this.databaseService.supabase
      .from("email_verifications")
      .select("id, resend_count, last_resent_at, token")
      .eq("user_id", userId)
      .is("verified_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!verif) {
      // No pending row. Before minting one, check the most recent row of ANY
      // status — otherwise "no pending row" would be an unlimited send button
      // for an already-verified account, which is the cooldown's whole point.
      const { data: recent } = await this.databaseService.supabase
        .from("email_verifications")
        .select("created_at, last_resent_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (recent) {
        const lastActivity = new Date(
          recent.last_resent_at ?? recent.created_at,
        ).getTime();
        const since = (Date.now() - lastActivity) / 1000;
        if (since < 60) throw resendWait(60 - since);
      }

      // queueEmailVerification inserts the row and sends in one step, and
      // says whether the mail left: the person is told, as at sign-up.
      return resendAnswer(await this.queueEmailVerification(userId, email));
    }

    if (verif.last_resent_at) {
      const secondsSinceLast =
        (Date.now() - new Date(verif.last_resent_at).getTime()) / 1000;
      if (secondsSinceLast < 60) throw resendWait(60 - secondsSinceLast);
    }

    await this.databaseService.supabase
      .from("email_verifications")
      .update({
        resend_count: verif.resend_count + 1,
        last_resent_at: new Date().toISOString(),
      })
      .eq("id", verif.id);

    // A refused send still counts toward the one-a-minute cooldown above: it
    // also paces calls into a mailer that is failing, and the page says
    // "try again in a minute" to match.
    return resendAnswer(await this.queueEmailVerification(userId, email));
  }

  /**
   * Someone's own typo in the sign-up address (r104 onboarding gap 2): the
   * mail went to a stranger or to nobody, and the check-your-email page offered
   * only Resend to that same address. The owner of an UNVERIFIED account moves
   * it to the address they meant.
   *
   * Never for a verified account (that address was proved; moving it is the
   * profile's job, with its own proof). The address must be free, by the same
   * lookup sign-up uses. At most 2 changes a minute per account. Every
   * pending verification row is deleted FIRST, so a link mailed to the old
   * address can never verify the new one; if that delete fails nothing else
   * is written (503). The new address is written compare-and-set on the old
   * address and `email_verified = false`; a unique clash answers 409 like the
   * lookup does. A new session pair is returned because the session token
   * carries the address. ADR 0390.
   */
  private readonly addressChanges = new Map<string, number[]>();
  static readonly ADDRESS_CHANGES_PER_MINUTE = 2;

  async changeUnverifiedEmail(
    userId: string,
    rawEmail: string,
    sessionHouse: string | null = null,
  ): Promise<TokenPair & { email: string }> {
    const now = Date.now();
    const recent = (this.addressChanges.get(userId) ?? []).filter(
      (t) => now - t < 60_000,
    );
    if (recent.length >= AuthService.ADDRESS_CHANGES_PER_MINUTE) {
      throw new HttpException(
        {
          message: "Please wait a minute before changing the address again",
          code: "ADDRESS_CHANGE_RATE_LIMITED",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.addressChanges.set(userId, recent);

    const email = (rawEmail ?? "").toLowerCase().trim();
    const { data: row, error: readErr } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (readErr || !row) {
      this.logger.error(
        `changeUnverifiedEmail could not read ${userId}: ${readErr?.message ?? "no row"}`,
      );
      throw new ServiceUnavailableException(
        "Could not change the address right now. Please try again.",
      );
    }
    if (row.email_verified === true) {
      throw new ConflictException({
        message: "This address is already verified and cannot be changed here",
        code: "EMAIL_ALREADY_VERIFIED",
      });
    }
    if (email === String(row.email ?? "").toLowerCase()) {
      throw new BadRequestException("That is already this account's address");
    }
    if (await this.emailAlreadyRegistered(email)) {
      throw new ConflictException({
        message: "That address already has an account",
        code: "EMAIL_TAKEN",
      });
    }

    const { error: voidErr } = await this.databaseService.supabase
      .from("email_verifications")
      .delete()
      .eq("user_id", userId)
      .is("verified_at", null);
    if (voidErr) {
      this.logger.error(
        `changeUnverifiedEmail could not void ${userId}'s old links: ${voidErr.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not change the address right now. Please try again.",
      );
    }

    // A reset link mailed to the old address must die with it: otherwise
    // whoever owns that mailbox can still set the password after the move.
    // Fail closed, like the verification links above.
    const { error: resetVoidErr } = await this.databaseService.supabase
      .from("password_resets")
      .update({ used_at: new Date().toISOString() })
      .eq("user_id", userId)
      .is("used_at", null);
    if (resetVoidErr) {
      this.logger.error(
        `changeUnverifiedEmail could not void ${userId}'s old reset links: ${resetVoidErr.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not change the address right now. Please try again.",
      );
    }

    // The move also ends every session minted under the old address; the
    // pair returned below is minted under the new version.
    const fromVersion = sessionVersionOf(row);
    const { data: written, error: writeErr } =
      await this.databaseService.supabase
        .from("users")
        .update({ email, session_version: fromVersion + 1 })
        .eq("user_id", userId)
        .eq("email", row.email)
        .eq("email_verified", false)
        .eq("session_version", fromVersion)
        .select("*")
        .maybeSingle();
    if (writeErr) {
      if ((writeErr as { code?: string }).code === "23505") {
        throw new ConflictException({
          message: "That address already has an account",
          code: "EMAIL_TAKEN",
        });
      }
      this.logger.error(
        `changeUnverifiedEmail could not write ${userId}: ${writeErr.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not change the address right now. Please try again.",
      );
    }
    if (!written) {
      throw new ConflictException({
        message: "This account changed while you were doing that. Reload and try again.",
        code: "ACCOUNT_MOVED",
      });
    }

    this.websocketGateway?.endStaleSessions(userId, sessionVersionOf(written));
    await this.queueEmailVerification(userId, email);
    const tokens = await this.generateTokens(
      written,
      false,
      sessionHouse ?? written.restaurant_id ?? null,
    );
    return { ...tokens, email };
  }

  /**
   * Find the account an OAuth identity belongs to. Never creates one.
   *
   * This used to self-provision: an unknown address that passed Google's token
   * check was INSERTed as `role: "manager"` into `DEFAULT_RESTAURANT_ID`. That
   * variable is set in production, `POST /auth/oauth/google` is unauthenticated,
   * and `verifyGoogleToken` only checks the audience and `email_verified` — no
   * domain restriction. So anyone on the internet holding any Google account
   * could mint themselves a manager of a real tenant by signing in. Verified
   * against production 2026-09-01 (the default id resolved to a live restaurant
   * carrying real inventory); no account had come in that way yet.
   *
   * The auto-create is removed outright rather than re-gated on the env var:
   * an unset variable was the only thing standing between the public internet
   * and a manager role, and a stray value in a future environment must not be
   * able to reopen it. Registration is where a restaurant gets created or an
   * invite redeemed — OAuth sign-in only ever resolves an EXISTING account.
   */
  async findOrCreateOAuthUser(params: {
    provider: "google" | "microsoft";
    providerId: string;
    email: string;
    name: string;
  }) {
    const { provider, email } = params;

    // Normalised like every other lookup (checkEmailExists, resolveSignInMethods).
    // `users.email` is UNIQUE and case-sensitive, so a mixed-case stored address
    // against Google's lower-cased claim used to miss and fall through to the
    // create branch — the same defect wearing a different hat.
    const normalizedEmail = email.toLowerCase().trim();

    const { data: user } = await this.databaseService.supabase
      .from("users")
      .select("*")
      .eq("email", normalizedEmail)
      .single();

    if (!user) {
      this.logger.warn(
        `Rejected ${provider} sign-in for unknown email; no account exists`,
      );
      throw new UnauthorizedException(oauthSignInRefused(provider));
    }

    // An address is not an authorisation. Resolving by email alone is what let
    // a Microsoft token for an address sign the holder in as the user who owns
    // it — including a password-only user who had never used Microsoft. The
    // account must actually USE this provider.
    const linked = await this.oauthAccountIsLinked(user, params);
    if (!linked) {
      this.logger.warn(
        `Rejected ${provider} sign-in for ${user.user_id}; account is not linked to that provider`,
      );
      // Same sentence as the unknown-address branch above, on purpose: this
      // route is public, and two sentences would tell a stranger which
      // addresses have accounts.
      throw new UnauthorizedException(oauthSignInRefused(provider));
    }

    return user;
  }

  /**
   * Does this account actually use this provider?
   *
   * Follows `resolveLinkedProviderIds` rather than forming a second opinion:
   * `user_oauth_accounts` is the source of truth, and `users.oauth_provider` is
   * a legacy hint consulted ONLY when there are no rows at all.
   *
   * TWO CENSUSES, TWO DATES. They are different measurements and must not be
   * read as one:
   *
   *   - **2026-08-26 (ADR 0024):** `oauth_provider` was NULL for 9 of 10
   *     production users, including the one user who genuinely had a linked
   *     Google account. That is why the column is a hint and not the answer —
   *     treating it as the answer produced the fabricated "this account uses
   *     Google sign-in" message.
   *   - **2026-09-12 (this change):** 8 users; all 8 carry a password hash; 1
   *     row in `user_oauth_accounts` (google); 0 Microsoft links; 1 user with
   *     the legacy column set — and that user is the SAME user who has the link
   *     row. So requiring a link locks nobody out, and there is no production
   *     account today that reaches the legacy branch below.
   *
   * Three differences from `resolveLinkedProviderIds`, all deliberate:
   *
   *   1. It reads `provider_user_id` as well, and the token's own subject id
   *      must match it — ALWAYS, with no branch that settles for the provider
   *      name. The address is not the identity: two different Microsoft
   *      accounts can present the same address over time, and only the
   *      provider's subject id distinguishes them. Both providers supply one —
   *      Google's `sub` and Microsoft's `oid`.
   *
   *      An earlier version of this method matched a row with a BLANK
   *      `provider_user_id` on the provider alone, justified as "a row this
   *      codebase could have written". That justification was an assumption,
   *      and checking it killed it: `provider_user_id` is `text NOT NULL`
   *      (`20260805000000_baseline_from_production.sql:5768`, unaltered by any
   *      later migration), and the ONE insert in this repo
   *      (`linkOAuthProvider`'s upsert) writes a subject that came out of a
   *      verified token — both verifiers now refuse a token with no subject.
   *      So no writer here can produce a blank, the carve-out protected nobody,
   *      and it was the one branch that could authorise on an address alone.
   *      Removed, which is what makes the rule above a rule rather than a
   *      tendency.
   *   2. **The legacy branch compares a subject too**, against `users.oauth_id`
   *      — the column `linkOAuthProvider` writes beside `oauth_provider` and
   *      which nothing had ever read back. Without this, `oauth_provider =
   *      'google'` with no row is an UNBOUND claim: it names a provider but no
   *      account, so any Google identity presenting that verified address
   *      signs in. That state was reachable — `unlinkOAuthProvider` produced it
   *      until this change (see the note there) — so a legacy hint with no
   *      `oauth_id`, or with one that does not match, refuses.
   *   3. A FAILED READ REFUSES. `resolveLinkedProviderIds` answers a display
   *      question, where an empty list is a survivable wrong answer; this
   *      answers an authorisation question, where "I could not read the table"
   *      must never resolve to either "linked" or "not linked".
   */
  private async oauthAccountIsLinked(
    user: {
      user_id: string;
      oauth_provider?: string | null;
      oauth_id?: string | null;
    },
    params: { provider: "google" | "microsoft"; providerId: string },
  ): Promise<boolean> {
    const { provider, providerId } = params;

    const { data: rows, error } = await this.databaseService.supabase
      .from("user_oauth_accounts")
      .select("provider, provider_user_id")
      .eq("user_id", user.user_id);

    if (error) {
      // supabase-js RESOLVES `{ data, error }`; it does not throw. Without this
      // branch an unreachable table would arrive as `rows: null`, read as "no
      // links", and be reported as "not linked" — an answer manufactured out
      // of a question that was never answered.
      this.logger.error(
        `Link check failed for ${provider} sign-in: ${error.message}`,
      );
      throw new UnauthorizedException(LINK_CHECK_UNAVAILABLE);
    }

    const linkRows = (rows ?? []) as {
      provider: string | null;
      provider_user_id: string | null;
    }[];

    if (linkRows.length > 0) {
      const forProvider = linkRows.filter((row) => row.provider === provider);
      if (forProvider.length === 0) return false;

      // No `withSubject.length === 0 -> return true` escape. A row that will
      // not say WHICH account it is does not authorise a sign-in; see the note
      // above on why that branch protected nobody.
      return (
        typeof providerId === "string" &&
        providerId.length > 0 &&
        forProvider.some(
          (row) =>
            typeof row.provider_user_id === "string" &&
            row.provider_user_id.length > 0 &&
            row.provider_user_id === providerId,
        )
      );
    }

    // Legacy branch: no rows at all. The column names a provider; `oauth_id`
    // names the account. Both must be present and the subject must match, or
    // this is an unbound claim and refuses.
    if (user.oauth_provider !== provider) return false;
    const legacySubject =
      typeof user.oauth_id === "string" ? user.oauth_id.trim() : "";
    return (
      legacySubject.length > 0 &&
      typeof providerId === "string" &&
      legacySubject === providerId
    );
  }

  /**
   * Check if an email is already registered.
   * Returns true if email exists, false otherwise.
   */
  async checkEmailExists(email: string): Promise<boolean> {
    return this.emailAlreadyRegistered(email.toLowerCase().trim());
  }

  /** A failed users read is not "email is free". */
  private async emailAlreadyRegistered(email: string): Promise<boolean> {
    const { data: existing, error } = await this.databaseService.supabase
      .from("users")
      .select("email")
      .eq("email", email)
      .maybeSingle();
    if (error) {
      throw new InternalServerErrorException(
        "Could not check whether that email is already registered",
      );
    }
    return !!existing;
  }

  /** Build profile payload for GET/PATCH /auth/me */
  async getProfileForUser(userId: string) {
    const { data: user, error } = await this.databaseService.supabase
      .from("users")
      .select(
        "user_id, email, name, phone, role, password_hash, oauth_provider, restaurant_id, email_verified",
      )
      .eq("user_id", userId)
      .single();

    if (error || !user) {
      throw new UnauthorizedException("User not found");
    }

    const linkedProviders = await this.getLinkedProviders(userId);

    return {
      userId: user.user_id,
      email: user.email,
      name: user.name,
      phone: user.phone ?? null,
      role: user.role,
      restaurantId: user.restaurant_id ?? null,
      hasPassword: !!user.password_hash,
      linkedProviders,
      // OD-79: the single web reader (ProtectedRoute) compares
      // `user?.emailVerified === false`, and AuthContext populates `user`
      // only from this endpoint — never by decoding the JWT. Omitting the
      // field made that comparison `undefined === false`, so the gate could
      // not fire. Read from the column, not the token: `verifyEmail` updates
      // the row, and a token issued before that would still say false.
      emailVerified: user.email_verified ?? false,
    };
  }

  async updateProfile(
    userId: string,
    updates: { name?: string; phone?: string },
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) {
      const trimmed = updates.name.trim();
      if (trimmed.length < 2) {
        throw new BadRequestException(
          "Display name must be at least 2 characters",
        );
      }
      patch.name = trimmed;
    }
    if (updates.phone !== undefined) {
      patch.phone = updates.phone.trim() || null;
    }

    if (Object.keys(patch).length === 0) {
      return this.getProfileForUser(userId);
    }

    const { error } = await this.databaseService.supabase
      .from("users")
      .update(patch)
      .eq("user_id", userId);

    if (error) {
      this.logger.error(`updateProfile failed: ${error.message}`);
      throw new BadRequestException("Failed to update profile");
    }

    return this.getProfileForUser(userId);
  }

  /**
   * Change (or first set) the password of a signed-in person, and sign out
   * every OTHER session of theirs (ADR 0225; the founder, 2026-09-25, round
   * 4, item 17). The session that made the change is the one kept: it gets
   * the returned pair, minted under the new version in the house it was in.
   * Its own old tokens die with the others, so a client that ignores the
   * returned pair is signed out too.
   */
  async changePassword(
    userId: string,
    currentPassword: string | undefined,
    newPassword: string,
    session: {
      restaurantId?: string | null;
      devBypass?: boolean;
      authTime?: number | null;
    } = {},
  ): Promise<TokenPair> {
    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException(
        "New password must be at least 8 characters",
      );
    }

    const { data: user, error } = await this.databaseService.supabase
      .from("users")
      .select("password_hash")
      .eq("user_id", userId)
      .single();

    if (error || !user) {
      throw new UnauthorizedException("User not found");
    }

    if (user.password_hash) {
      if (!currentPassword) {
        throw new BadRequestException("Current password is required");
      }
      const valid = await bcrypt.compare(currentPassword, user.password_hash);
      if (!valid) {
        throw new UnauthorizedException("Current password is incorrect");
      }
    } else if (!isFreshSignIn(session.authTime)) {
      // QA round 11, R11-08: with no password to prove, ADDING one asked for
      // nothing but a live access token -- a stolen one bought a durable
      // email+password sign-in that outlived it. The passkey enrolment gate
      // (passkeys.service.ts assertProvedItIsYou, founder 2026-09-25 item 29)
      // applies: a sign-in in the last ten minutes, else sign in again. 403,
      // never 401, so the web does not refresh and retry it silently.
      throw new ForbiddenException({
        code: STEP_UP_REQUIRED,
        message:
          "You signed in more than ten minutes ago. Sign in again, then add your password. Nothing was changed.",
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, this.SALT_ROUNDS);
    // R1 (audit 3aaaf502e, 2026-09-26): pass the hash just verified above so
    // the write below refuses to land on any row whose password_hash has
    // since moved — see setPasswordEndingSessions's expectedCurrentHash.
    // Without this, an attacker who still knows the OLD password could win
    // a race against the victim's own resetPassword: the write matched only
    // on session_version, so it could overwrite a hash the victim had
    // already replaced, minting the attacker fresh tokens.
    const row = await this.setPasswordEndingSessions(
      userId,
      passwordHash,
      "changePassword",
      user.password_hash ?? null,
    );

    // ADR 0229 (founder 2026-09-26, round 7, item 44): a change keeps every
    // passkey, as a reset does, and tells the account which ones still sign
    // it in. Never throws: the password is already changed.
    await this.mailPasswordChangedNotice(userId, "change");

    // The kept session: same house as the token that asked, same dev-bypass
    // standing (already re-checked against the environment by the caller).
    // No fallback to the raw users row here (R4, audit 3aaaf502e): a session
    // that names no house (ADR 0164's houseless state) stays houseless —
    // generateTokens below only ever mints a house session.restaurantId
    // already named, and re-checks that against an active membership row.
    const house = session.restaurantId ?? null;
    return this.generateTokens(
      {
        ...row,
        restaurant_id: house,
      },
      session.devBypass === true,
      house,
      typeof session.authTime === "number" ? session.authTime : null,
    );
  }

  /** Minimum seconds between password-reset requests for the same email. */
  private readonly RESET_REQUEST_COOLDOWN_SECONDS = 60;

  /**
   * Request a password reset. Always resolves the same way regardless of
   * whether the email matches an account — enumeration resistance is the
   * point. The only branch that differs is entirely internal: no row is
   * inserted and no email is sent for an unknown address, but the caller
   * cannot observe that from the response or the response time: the answer is
   * returned before any database round trip, and everything that depends on
   * the account (lookup, cooldown read, insert, mail) runs in the background
   * in requestPasswordResetInBackground (QA round 18, R11-04).
   *
   * Per-email throttling lives here as a DB timestamp check, same pattern as
   * resendVerification() above. Per-IP throttling is a separate, coarser
   * layer in RequestPasswordResetThrottleGuard (auth.controller.ts) — it
   * cannot see which email was requested, only where the requests are coming
   * from, so it catches a burst across many addresses that this per-email
   * check would wave through one at a time.
   */
  async requestPasswordReset(
    email: string,
    requestIp: string | null,
  ): Promise<{ sent: true }> {
    const normalizedEmail = email.trim().toLowerCase();

    void this.requestPasswordResetInBackground(
      normalizedEmail,
      requestIp,
    ).catch((err) =>
      this.logger.error(
        `Password reset request failed for ${normalizedEmail}: ${err?.message}`,
      ),
    );

    return { sent: true };
  }

  /** The account-dependent part of requestPasswordReset, off the request's clock. */
  private async requestPasswordResetInBackground(
    normalizedEmail: string,
    requestIp: string | null,
  ): Promise<void> {
    const { data: user } = await this.databaseService.supabase
      .from("users")
      .select("user_id, name, email")
      .eq("email", normalizedEmail)
      .maybeSingle();

    // Always return the same shape. Do not throw NotFound here — that is
    // exactly the timing/branching oracle enumeration relies on.
    if (!user) {
      this.logger.log(
        `Password reset requested for unknown email (no-op): ${normalizedEmail}`,
      );
      return;
    }

    const { data: recent } = await this.databaseService.supabase
      .from("password_resets")
      .select("created_at")
      .eq("email", normalizedEmail)
      .is("used_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (recent) {
      const secondsSinceLast =
        (Date.now() - new Date(recent.created_at).getTime()) / 1000;
      if (secondsSinceLast < this.RESET_REQUEST_COOLDOWN_SECONDS) {
        // Still return success. Revealing "please wait" also reveals the
        // email exists — the whole reason this method is enumeration-safe is
        // that every branch produces the same response.
        this.logger.log(
          `Password reset re-requested within cooldown for ${normalizedEmail} — suppressing duplicate email`,
        );
        return;
      }
    }

    // AC-06: the database keeps sha256(token) only; the token itself exists
    // in the mailed link and nowhere else.
    const { token: resetToken, tokenHash } = newResetToken();
    const { data: reset, error: insertErr } =
      await this.databaseService.supabase
        .from("password_resets")
        .insert({
          user_id: user.user_id,
          email: normalizedEmail,
          requested_ip: requestIp,
          token_hash: tokenHash,
        })
        .select("id")
        .single();

    if (insertErr || !reset) {
      this.logger.error(
        `Failed to create password reset row for ${normalizedEmail}: ${insertErr?.message}`,
      );
      // Do not leak the failure to the caller — same reasoning as above.
      return;
    }

    // FRONTEND_URL is a comma-separated CORS allow-list; canonicalOrigin()
    // takes only its first entry (template-config.ts).
    const frontendUrl =
      canonicalOrigin(this.configService.get("FRONTEND_URL")) ||
      "https://mudavym.com";
    const resetUrl = `${frontendUrl}/reset-password?token=${resetToken}`;

    // Not awaited (QA round 11, R11-04): the send took ~300 ms that an
    // unknown address never spent, so the response time said whether the
    // account exists -- what the doc comment above says it must not. The
    // emailed sign-in code already sends this way (sign-in-codes.service.ts).
    void this.sendPasswordResetMail(normalizedEmail, user.name, resetUrl);
  }

  /** The reset mail, sent off the request's clock; failures are logged only. */
  private async sendPasswordResetMail(
    to: string,
    name: string,
    resetUrl: string,
  ): Promise<void> {
    try {
      const { passwordResetEmailTemplate } =
        await import("../communications/email-templates");
      const result = await this.gmailService.sendEmail({
        to: [to],
        subject: "Reset your Mudavym password",
        html: passwordResetEmailTemplate({ name, resetUrl }),
      });
      if (!result.success) {
        this.logger.warn(
          `Password reset email not delivered to ${to}: ${result.error}`,
        );
      }
    } catch (err) {
      this.logger.error(`Failed to send password reset email: ${err.message}`);
    }
  }

  /**
   * Consume a password-reset token. Single-use, and the use is claimed FIRST
   * (AC-06): one conditional update (`token_hash` matches, `used_at` is null,
   * not expired) stamps `used_at` and returns the row, and only the request
   * that gets a row back goes on to write a password. Two requests holding the
   * same link used to both read it as unused, both write a password, and only
   * then stamp it; now the database decides, once.
   *
   * Every other still-live reset row for the user is retired alongside, so a
   * stale link from an earlier request cannot be replayed after a newer one
   * succeeds. If the password write itself fails the claim is given back, so a
   * transient fault does not burn a link the person has not been able to use.
   */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    const tokenHash = hashResetToken(token);
    const claimedAt = new Date().toISOString();

    const { data: claimed, error: claimError } =
      await this.databaseService.supabase
        .from("password_resets")
        .update({ used_at: claimedAt })
        .eq("token_hash", tokenHash)
        .is("used_at", null)
        .gt("expires_at", claimedAt)
        .select("id, user_id, email")
        .maybeSingle();

    if (claimError) {
      this.logger.error(
        `resetPassword could not claim a reset link: ${claimError.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not use this reset link right now. Nothing was done; try again.",
      );
    }

    if (!claimed) {
      // Not claimed: say WHY, with the three messages it always had. Read-only;
      // nothing below can spend the link.
      const { data: reset, error: whyError } =
        await this.databaseService.supabase
          .from("password_resets")
          .select("used_at, expires_at")
          .eq("token_hash", tokenHash)
          .maybeSingle();
      if (whyError) {
        // A failed read is a fault to retry, never "invalid link" (the
        // database's own words stay in the log).
        this.logger.error(`Reset link read failed: ${whyError.message}`);
        throw new ServiceUnavailableException(
          "Could not use this reset link right now. Nothing was done; try again.",
        );
      }
      const refuse = (reason: string, message: string) => {
        this.recordAuthFailure({ route: "reset-password", reason });
        return new BadRequestException(message);
      };
      if (!reset) {
        throw refuse("invalid", "Invalid or expired reset link");
      }
      if (reset.used_at) {
        throw refuse("used", "This reset link has already been used");
      }
      if (new Date(reset.expires_at).getTime() < Date.now()) {
        throw refuse("expired", "This reset link has expired");
      }
      // Live and unused, yet not claimed: another request holding the same
      // link won the claim a moment ago and has not finished (or gave it back).
      throw refuse(
        "contended",
        "This reset link is being used right now. Try again in a moment.",
      );
    }
    const reset = claimed;

    try {
      const passwordHash = await bcrypt.hash(newPassword, this.SALT_ROUNDS);

      // ADR 0225: the new password and the end of every session minted before
      // it are one write. A reset is made from no session, so none is kept.
      // The link was mailed to `reset.email`; following it proves that mailbox,
      // so the write also verifies it when it is still the account's address
      // (ADR 0229 fork 6, item 67).
      await this.setPasswordEndingSessions(
        reset.user_id,
        passwordHash,
        "resetPassword",
        undefined,
        typeof reset.email === "string" ? reset.email : null,
      );
    } catch (err) {
      // Nothing was changed: give the link back (best effort; the person can
      // also simply ask for another). A link refused because the account has
      // since moved address (b69895865) is refused again on every retry by
      // that same check, so giving it back does not make it usable.
      const { error: releaseError } = await this.databaseService.supabase
        .from("password_resets")
        .update({ used_at: null })
        .eq("id", reset.id);
      if (releaseError) {
        this.logger.warn(
          `resetPassword could not give a reset link back after a failed write: ${releaseError.message}`,
        );
      }
      throw err;
    }

    const usedAt = claimedAt;

    // Retire any other still-pending reset for the same user in one statement,
    // so a second unused link from an earlier request cannot be replayed after
    // this one succeeds.
    const { error: spendErr } = await this.databaseService.supabase
      .from("password_resets")
      .update({ used_at: usedAt })
      .eq("user_id", reset.user_id)
      .is("used_at", null);
    if (spendErr) {
      // supabase-js resolves `{ error }`; ignoring it left the other links
      // live after the password changed, and told the person it was all done.
      // This link was claimed (spent) before the write, so a retry of it is
      // refused as used; the message says the password is saved.
      this.logger.error(
        `resetPassword could not spend the reset links of ${reset.user_id}: ${spendErr.message}`,
      );
      // The password is already reset and every session ended, so the
      // account is told now (NIST SP 800-63B-4 §4.2), before the 503: a
      // person who never retries must not leave the owner unwarned. A retry
      // sends a second notice, which is the safe side. Never throws.
      await this.mailPasswordChangedNotice(reset.user_id, "reset");
      throw new ServiceUnavailableException(RESET_LINKS_FAULT);
    }

    // ADR 0229 (founder 2026-09-26, round 7, item 44, superseding item 37's
    // "reset RETIRES every passkey"): a reset keeps every passkey -- what
    // Google, Apple, Microsoft, GitHub and Okta do -- and the account is told,
    // with the passkeys that still sign it in listed for review (NIST SP
    // 800-63B-4 §4.2: an account-recovery event always notifies). Never
    // throws: the password is already reset and the link already spent.
    await this.mailPasswordChangedNotice(reset.user_id, "reset");

    // Every session this person had is now signed out (ADR 0225): not by
    // tracking the tokens issued to them (TokenBlacklistService can only
    // deny a token it is handed), but by the session version the write above
    // moved, which every token carries and every reader checks. See
    // session-version.ts.
  }

  /**
   * "Your password was reset / changed", to the account's own address (read
   * from `users`, never from the request), listing every passkey that still
   * signs the account in (ADR 0229, round 7, item 44). Industry keeps passkeys
   * across a password reset and a change and notifies instead; this mail is
   * the "review your passkeys" prompt, and it reaches the mailbox -- the one
   * channel an intruder inside a session does not control.
   *
   * Returns whether the mail was handed to the mail service. Never throws: the
   * password write already happened, and a failed notice must not turn a
   * finished reset into a reported failure. A failure is logged; when the
   * passkeys cannot be read the mail says so rather than claiming there are
   * none (absence is not reported as "no passkeys").
   */
  async mailPasswordChangedNotice(
    userId: string,
    how: "reset" | "change",
  ): Promise<boolean> {
    try {
      const { data: person, error } = await this.databaseService.supabase
        .from("users")
        .select("email, name")
        .eq("user_id", userId)
        .maybeSingle();
      const to = typeof person?.email === "string" ? person.email.trim() : "";
      if (error || !to) {
        this.logger.error(
          `password ${how} for ${userId}: the notice was not sent, the address could not be read -- ${error?.message ?? "no address"}`,
        );
        return false;
      }

      let passkeys: PasskeyStillLive[] | null = null;
      const { data: rows, error: pkErr } = await this.databaseService.supabase
        .from("user_passkeys")
        .select("nickname, device_type, created_at")
        .eq("user_id", userId)
        .is("revoked_at", null)
        .order("created_at", { ascending: true });
      if (pkErr) {
        this.logger.error(
          `password ${how} for ${userId}: the passkeys could not be read for the notice -- ${pkErr.message}`,
        );
      } else {
        passkeys = ((rows as Array<Record<string, unknown>> | null) ?? []).map(
          (r) => ({
            nickname: typeof r.nickname === "string" ? r.nickname : null,
            deviceType:
              r.device_type === "multiDevice" ? "multiDevice" : "singleDevice",
            createdAt: String(r.created_at ?? ""),
          }),
        );
      }

      const result = await this.gmailService.sendEmail({
        to: [to],
        subject:
          how === "reset"
            ? "Your Mudavym password was reset"
            : "Your Mudavym password was changed",
        html: passwordChangedEmailTemplate({
          name: typeof person?.name === "string" ? person.name : null,
          how,
          at: new Date().toISOString(),
          passkeys,
        }),
      });
      if (!result?.success) {
        this.logger.warn(
          `password ${how} for ${userId}: the notice was not delivered -- ${result?.error}`,
        );
        return false;
      }
      return true;
    } catch (e) {
      this.logger.error(
        `password ${how} for ${userId}: the notice threw -- ${(e as Error).message}`,
      );
      return false;
    }
  }

  /**
   * The providers actually linked to a user, as registry ids.
   *
   * `user_oauth_accounts` is the source of truth — one row per linked account.
   * `users.oauth_provider` is a **legacy hint only** and is consulted just when
   * there are no rows at all: it is NULL for 9 of the 10 production users as of
   * 2026-08-26, including the single user who genuinely does have a linked
   * Google account. Treating that column as the answer is what produced the
   * fabricated "This account uses Google sign-in" message (ADR 0024).
   *
   * Unknown provider strings are dropped rather than passed through, so a stray
   * row can never make the login page offer a method that does not exist.
   */
  async resolveLinkedProviderIds(
    userId: string,
  ): Promise<IdentityProviderId[]> {
    const { data: rows } = await this.databaseService.supabase
      .from("user_oauth_accounts")
      .select("provider")
      .eq("user_id", userId);

    const set = new Set<IdentityProviderId>();
    for (const row of (rows ?? []) as { provider: string }[]) {
      if (isKnownIdentityProviderId(row.provider)) set.add(row.provider);
    }

    // Legacy fallback — see the note above on why this is a hint, not a fact.
    if (set.size === 0) {
      const { data: user } = await this.databaseService.supabase
        .from("users")
        .select("oauth_provider")
        .eq("user_id", userId)
        .maybeSingle();
      const legacy = user?.oauth_provider;
      if (typeof legacy === "string" && isKnownIdentityProviderId(legacy)) {
        set.add(legacy);
      }
    }

    return sortForDisplay(
      [...set]
        .map((id) => getIdentityProvider(id))
        .filter((p): p is IdentityProviderDescriptor => !!p),
    ).map((p) => p.id);
  }

  /**
   * Boolean shape kept for existing callers (`GET /auth/me`, link/unlink).
   * Delegates so provider names live in exactly one place — the registry.
   */
  async getLinkedProviders(userId: string): Promise<{
    google: boolean;
    microsoft: boolean;
  }> {
    const linked = new Set(await this.resolveLinkedProviderIds(userId));
    return {
      google: linked.has("google"),
      microsoft: linked.has("microsoft"),
    };
  }

  /**
   * Identity-first sign-in: given an email, which methods does this identity
   * actually have? Sourced from `password_hash` and `user_oauth_accounts`, not
   * from guesswork and never from the address's domain.
   *
   * Three outcomes, each honest about a different thing:
   *
   *   1. Account with methods  -> exactly those methods.
   *   2. Account with none     -> `methods: []`, `noSignInMethod: true`. True,
   *      and the only thing this endpoint confirms that `GET /auth/check-email`
   *      does not already. That population is precisely who this change exists
   *      to unbreak.
   *   3. No such account       -> the standard enabled set, indistinguishable
   *      from a fully-provisioned account. Says nothing about the address, and
   *      the user falls through to the existing "Invalid credentials".
   *
   * On enumeration: revealing is a deliberate choice, not an accident (ADR
   * 0024). The leak already exists — `GET /auth/check-email` is `@Public()` and
   * answers `available: true/false` to anyone (`POST /auth/register` also
   * replied "Email already registered" until it was closed, 2026-09-18). This makes it intentional, narrower in
   * shape, and rate-limited. `requestPasswordReset` stays enumeration-safe and
   * is untouched.
   */
  async resolveSignInMethods(email: string): Promise<SignInMethodsResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const declared = sortForDisplay([...IDENTITY_PROVIDERS]);

    const { data: user } = await this.databaseService.supabase
      .from("users")
      .select("user_id, password_hash")
      .eq("email", normalizedEmail)
      .maybeSingle();

    if (!user) {
      return {
        email: normalizedEmail,
        methods: defaultSignInMethods(),
        unavailable: [],
        declared,
        noSignInMethod: false,
      };
    }

    const ids: IdentityProviderId[] = [];
    if (user.password_hash) ids.push("password");
    ids.push(...(await this.resolveLinkedProviderIds(user.user_id)));

    // A linked provider that is declared-but-disabled is linked-but-unusable:
    // it belongs in `unavailable` (where it carries its reason), not in
    // `methods`, which is the set the user can act on right now.
    const descriptors = sortForDisplay(
      ids
        .map((id) => getIdentityProvider(id))
        .filter((p): p is IdentityProviderDescriptor => !!p),
    );

    return {
      email: normalizedEmail,
      methods: descriptors.filter((p) => p.enabled),
      unavailable: descriptors.filter((p) => !p.enabled),
      declared,
      // Keyed on *linked at all*, not on *usable*: an account with a linked
      // Microsoft identity does have a sign-in method, it just has none this
      // page can drive yet. Telling that user "you have no sign-in method"
      // would be false.
      noSignInMethod: descriptors.length === 0,
    };
  }

  async linkOAuthProvider(
    userId: string,
    provider: "google" | "microsoft",
    token: string,
  ) {
    if (!token?.trim()) {
      throw new BadRequestException("OAuth token is required");
    }

    let providerId: string;
    let email: string;

    if (provider === "google") {
      const googleUser = await this.verifyGoogleToken(token);
      providerId = googleUser.sub;
      email = googleUser.email;
    } else {
      const msUser = await this.verifyMicrosoftToken(token);
      providerId = msUser.oid;
      email = msUser.email;
    }

    const { data: me, error: meError } = await this.databaseService.supabase
      .from("users")
      .select("email")
      .eq("user_id", userId)
      .single();
    // Without the address there is nothing to match the provider's against, and
    // the check below would pass for any account at all.
    if (meError || !me) {
      this.logger.error(
        `linkOAuthProvider could not read ${userId}: ${meError?.message ?? "no row"}`,
      );
      throw new ServiceUnavailableException(
        "Your account could not be read, so nothing was linked. Try again.",
      );
    }

    if (
      me?.email &&
      email &&
      me.email.toLowerCase() !== String(email).toLowerCase()
    ) {
      throw new BadRequestException(
        "OAuth account email must match your Mudavym email",
      );
    }

    const { data: existing } = await this.databaseService.supabase
      .from("user_oauth_accounts")
      .select("user_id")
      .eq("provider", provider)
      .eq("provider_user_id", providerId)
      .maybeSingle();

    if (existing && existing.user_id !== userId) {
      throw new ConflictException(
        "This OAuth account is already linked to another user",
      );
    }

    const { error } = await this.databaseService.supabase
      .from("user_oauth_accounts")
      .upsert(
        {
          user_id: userId,
          provider,
          provider_user_id: providerId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,provider" },
      );

    if (error) {
      this.logger.error(`linkOAuthProvider failed: ${error.message}`);
      throw new BadRequestException("Failed to link provider");
    }

    // Keep legacy columns in sync for older login paths
    await this.databaseService.supabase
      .from("users")
      .update({
        oauth_provider: provider,
        oauth_id: providerId,
      })
      .eq("user_id", userId);

    return this.getLinkedProviders(userId);
  }

  async unlinkOAuthProvider(userId: string, provider: "google" | "microsoft") {
    const linked = await this.getLinkedProviders(userId);
    const { data: user } = await this.databaseService.supabase
      .from("users")
      .select("password_hash, oauth_provider")
      .eq("user_id", userId)
      .single();

    const otherLinked =
      (provider === "google" ? linked.microsoft : linked.google) ||
      !!user?.password_hash;

    if (!otherLinked) {
      throw new BadRequestException(
        "Cannot unlink your only sign-in method. Set a password first.",
      );
    }

    await this.databaseService.supabase
      .from("user_oauth_accounts")
      .delete()
      .eq("user_id", userId)
      .eq("provider", provider);

    // Recompute the legacy columns FROM THE ROWS, unconditionally.
    //
    // This used to ask `getLinkedProviders` what to put in `oauth_provider` —
    // and `resolveLinkedProviderIds`, underneath it, falls back to reading
    // `oauth_provider` when there are no rows. Having just deleted the last
    // row, it read the very column it was about to overwrite and answered with
    // its current value, so unlinking Google left `oauth_provider = 'google'`
    // with ZERO rows and `oauth_id = null`: a claim naming a provider but no
    // account. Under ADR 0139's legacy branch that is an UNBOUND claim, and
    // before that branch learned to compare `oauth_id` it would have admitted
    // any Google identity presenting the same verified address. Proven with a
    // probe; the regression test is "unlink leaves no unbound legacy claim" in
    // oauth-provider-binding.spec.ts.
    //
    // The rows are the source of truth, so the rows are what this reads.
    //
    // THE ONE THING IT MUST NOT DO is touch a binding that belongs to another
    // provider. The first version of this fix recomputed unconditionally, and
    // that was a regression the merge gate's re-audit caught: a user with ZERO
    // rows and a legacy pair of (google, sub) who unlinks MICROSOFT — a
    // provider they never had — computed survivors `[]` and nulled BOTH
    // columns, destroying the Google binding. Worse, the pre-flight guard above
    // computes `linked` BEFORE the delete and could not see it, so a
    // password-less account in that state would have been locked out through
    // the very guard that exists to prevent that.
    //
    // So the rule has two cases, and the second is "not mine to touch":
    //
    //   rows survive   -> mirror one of them. `oauth_id` is carried over from
    //                     that row rather than nulled, which is what keeps the
    //                     pair bound (the old code nulled it even when it kept
    //                     a provider name — the same unbound pair from the
    //                     other direction).
    //   no rows at all -> the legacy pair IS the only binding. Clear it only if
    //                     it names the provider just unlinked. If it names the
    //                     other provider, leave it alone: this operation has no
    //                     business deciding anything about it, and an unbound
    //                     pair is already refused on the read side.
    const { data: remainingRows, error: remainingError } =
      await this.databaseService.supabase
        .from("user_oauth_accounts")
        .select("provider, provider_user_id")
        .eq("user_id", userId);

    if (remainingError) {
      // The delete already happened. Refusing to guess beats writing a legacy
      // pair derived from a read that failed.
      this.logger.error(
        `unlinkOAuthProvider could not re-read links for ${userId}: ${remainingError.message}`,
      );
      throw new BadRequestException(
        "Unlinked, but we could not refresh your sign-in methods. Reload and check before linking again.",
      );
    }

    const survivors = (
      (remainingRows ?? []) as {
        provider: string | null;
        provider_user_id: string | null;
      }[]
    ).filter(
      (row) =>
        typeof row.provider === "string" &&
        isKnownIdentityProviderId(row.provider) &&
        row.provider !== provider,
    );
    const next = survivors[0] ?? null;
    const legacyNamesThisProvider = user?.oauth_provider === provider;

    if (next || legacyNamesThisProvider) {
      const { error: legacyError } = await this.databaseService.supabase
        .from("users")
        .update({
          oauth_provider: next?.provider ?? null,
          oauth_id: next?.provider_user_id ?? null,
        })
        .eq("user_id", userId);

      // Bound and acted on, because ADR 0139 arm 5 RESTS on this write. If it
      // fails silently the delete has already happened, the caller gets a 200,
      // and the columns still name the account the user just revoked — so that
      // subject keeps signing in. Note for whoever reads this next:
      // `check_read_errors_not_swallowed.py` cannot see an un-destructured
      // `.update()`, so no guard catches this class. It has to be written.
      if (legacyError) {
        this.logger.error(
          `unlinkOAuthProvider could not rewrite the legacy pair for ${userId}: ${legacyError.message}`,
        );
        throw new BadRequestException(
          "Unlinked, but your saved sign-in details may still name that account. Reload and check before linking again.",
        );
      }
    }

    return this.getLinkedProviders(userId);
  }

  /**
   * Leaving a house on one's own (`POST /auth/me/leave-restaurant`).
   *
   * ONE REMOVAL PATH (ADR 0242, OD-204). This used to be a third, separate
   * removal: it revoked access and left the person's future shifts assigned to
   * someone who could no longer sign in, and left them on the roster. It is
   * now the members door's self-leave, which runs the same removal as the Team
   * page: unstarted shifts back to the open pool, one in progress cut, the
   * roster row gone, the leave filed, the owners and managers told what opened,
   * the membership stamped 'left' (so the leaver goes to /get-started), sockets
   * evicted and their pending invites cancelled.
   */
  async leaveRestaurant(userId: string, restaurantId: string): Promise<void> {
    const members = this.moduleRef?.get(MembersService, { strict: false });
    if (!members) {
      this.logger.error(
        "leaveRestaurant: the removal path is not wired, so nobody left",
      );
      throw new InternalServerErrorException(
        "Could not leave this restaurant. Nothing was changed; try again.",
      );
    }
    await members.removeMember(userId, restaurantId, userId);
  }

  async deleteAccount(userId: string): Promise<void> {
    // ADR 0242 (OD-204): an account that goes leaves each house through the one
    // removal path first. Checked before anything is written, so a gateway
    // without it refuses rather than deleting the account and leaving its
    // shifts on a person who no longer exists.
    const members = this.moduleRef?.get(MembersService, { strict: false });
    if (!members) {
      this.logger.error(
        "deleteAccount: the removal path is not wired, so nothing was deleted",
      );
      throw new InternalServerErrorException(
        "Could not delete your account. Nothing was changed; try again.",
      );
    }
    // Soft-guard: block if sole owner of any restaurant
    const notChecked = (what: string, message: string | undefined) => {
      this.logger.error(`deleteAccount: could not ${what}: ${message}`);
      return new ServiceUnavailableException(
        "Could not check whether you are the only owner of a restaurant, so your account was not deleted. Nothing was changed; try again.",
      );
    };
    const { data: ownerRows, error: ownerRowsError } = await this.databaseService.supabase
      .from("user_restaurant_access")
      .select("restaurant_id, role")
      .eq("user_id", userId)
      .eq("role", "owner")
      .eq("is_active", true);

    if (ownerRowsError)
      throw notChecked("read the houses they own", ownerRowsError.message);

    for (const row of ownerRows ?? []) {
      const { count, error: countError } = await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("*", { count: "exact", head: true })
        .eq("restaurant_id", row.restaurant_id)
        .eq("role", "owner")
        .eq("is_active", true);
      if (countError || count === null)
        throw notChecked("count a house's owners", countError?.message);
      if (count <= 1) {
        throw new BadRequestException(
          "Transfer ownership of all restaurants before deleting your account.",
        );
      }
    }

    // Every calendar link the person holds, in every house, stops and is
    // audited before anything is deleted (ADR 0111, 2026-09-21, round 6t).
    // The `users` delete below would cascade the rows away with no record of
    // them; this files one `calendar_link_revoked` row per link first.
    await stopCalendarLinksOnLeaving(
      this.databaseService.supabase,
      this.logger,
      {
        restaurantId: null,
        userId,
        actorUserId: userId,
        via: "AuthService.deleteAccount",
      },
    );

    // Read every house this account can still be evicted from, and can still
    // have its pending invites cancelled in, BEFORE the access rows go — the
    // fourth removal path (P9, round 3, 2026-09-19), alongside
    // `leaveRestaurant`, `MembersService.removeMember` and
    // `TeamService.deleteMember`, all three of which already call both
    // `evictFromHouse` and `cancelPendingInvitesFrom` per house. Without
    // this, a socket already subscribed to a house's room at the moment its
    // own owner self-deletes stays subscribed — `evictFromHouse` is never
    // invoked — and any invite the deleted account issued keeps granting
    // exactly what it said until it lapses on its own.
    const { data: activeHouses, error: activeHousesError } =
      await this.databaseService.supabase
        .from("user_restaurant_access")
        .select("restaurant_id")
        .eq("user_id", userId)
        .eq("is_active", true);

    if (activeHousesError) {
      this.logger.error(
        `deleteAccount could not read ${userId}'s active houses before deleting ` +
          `— refusing rather than deleting without knowing what to evict/cancel-invites-from: ` +
          `${activeHousesError.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not read your houses. Nothing was deleted; try again.",
      );
    }

    // Leave every house through THE removal (ADR 0242): unstarted shifts back
    // to the open pool, one in progress cut, the roster row gone, the leave
    // filed, owners and managers told what opened. Before the account rows
    // go, since a removal needs the person to still exist to be filed.
    for (const leaving of activeHouses ?? []) {
      await members.removeMember(userId, leaving.restaurant_id, userId);
    }

    await this.databaseService.supabase
      .from("user_oauth_accounts")
      .delete()
      .eq("user_id", userId);

    await this.databaseService.supabase
      .from("user_restaurant_access")
      .delete()
      .eq("user_id", userId);

    const { error } = await this.databaseService.supabase
      .from("users")
      .delete()
      .eq("user_id", userId);

    if (error) {
      this.logger.error(`deleteAccount failed: ${error.message}`);
      throw new BadRequestException("Failed to delete account");
    }

    for (const house of activeHouses ?? []) {
      this.websocketGateway?.evictFromHouse(userId, house.restaurant_id);
      await cancelPendingInvitesFrom(
        this.databaseService.supabase,
        userId,
        house.restaurant_id,
        this.logger,
      );
    }

    this.logger.log(`Account deleted: ${userId}`);
  }
}

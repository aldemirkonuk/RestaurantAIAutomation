import {
  Controller,
  Post,
  Body,
  UseGuards,
  Get,
  Req,
  HttpCode,
  HttpStatus,
  Logger,
  Headers,
  Param,
  Query,
  Patch,
  Delete,
  BadRequestException,
  GoneException,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { AuthService, LoginCredentials } from "./auth.service";
import { JwtAuthGuard } from "./guards/jwt-auth.guard";
import { RolesGuard } from "./guards/roles.guard";
import { Roles } from "./decorators/roles.decorator";
import { Public } from "./decorators/public.decorator";
import { AllowsTenantChange } from "../common/tenant/allows-tenant-change.decorator";
import { AllowsNoHouse } from "../common/tenant/allows-no-house.decorator";
import { AllowUnverified } from "./decorators/allow-unverified.decorator";
import { CheckEmailDto } from "./dto/check-email.dto";
import { ChangeUnverifiedEmailDto } from "./dto/change-unverified-email.dto";
import { VerifyEmailDto } from "./dto/verify-email.dto";
import { AcceptHeldMembershipDto } from "./dto/accept-held-membership.dto";
import { RegisterRestaurantDto } from "./dto/register-restaurant.dto";
import {
  RegisterAccountDto,
  RegisterGoogleAccountDto,
} from "./dto/register-account.dto";
import { CreateFirstHouseDto } from "./dto/create-first-house.dto";
import { JoinViaInviteDto } from "./dto/join-via-invite.dto";
import { InviteDto } from "./dto/invite.dto";
import { InviteBatchDto } from "./dto/invite-batch.dto";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { ChangePasswordDto } from "./dto/change-password.dto";
import { LinkProviderDto } from "./dto/link-provider.dto";
import { LeaveRestaurantDto } from "./dto/leave-restaurant.dto";
import {
  RequestPasswordResetDto,
  ResetPasswordDto,
} from "./dto/password-reset.dto";
import { PasswordResetThrottleGuard } from "./guards/password-reset-throttle.guard";
import { SignInMethodsDto } from "./dto/sign-in-methods.dto";
import { RateLimit } from "../common/rate-limit";
import { clientAddress } from "../common/rate-limit/client-address";
import {
  foldAccount,
  issueSignInDevice,
  readSignInDevice,
  signInDeviceSecret,
} from "../common/rate-limit/sign-in-device";
import { ConfigService } from "@nestjs/config";
import { logAuthFailure } from "./auth-failure-log";
import { Request } from "express";
import { devBypassAllowed, devBypassEnvEnabled } from "./dev-bypass.util";

@Controller("auth")
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /**
   * Login with email/password
   */
  // Public by DECISION, not by omission (ADR 0096): the caller has no token yet; obtaining one is what this route is for.
  @Public()
  @Post("login")
  // The /auth/ default (10 a minute per address), plus 10 a minute per
  // account: an address bucket alone let one password be guessed from as
  // many addresses as a caller has (QA round 14).
  @RateLimit({ limit: 10, windowSeconds: 60, accountField: "email" })
  @HttpCode(HttpStatus.OK)
  async login(@Body() credentials: LoginCredentials, @Req() req: Request) {
    // No "Login attempt: <email>" line any more (F-05): it put every typed
    // address in stdout in clear and said nothing about failure. The service
    // logs each refusal, structured, with a fingerprint instead.
    //
    // Known-device token (rate-limit/sign-in-device.ts): read once, here, and
    // handed to the service too, so a device that has signed in before has a
    // backoff of its own (login-backoff.ts) as well as a rate bucket of its own.
    const secret = signInDeviceSecret(
      this.config?.get<string>("JWT_SECRET") ?? process.env.JWT_SECRET,
    );
    const folded = foldAccount(String(credentials?.email ?? ""));
    const knownDevice = readSignInDevice(
      secret,
      credentials?.signInDevice,
      folded,
    );
    const tokens = await this.authService.login(credentials, {
      ip: clientAddress(req),
      deviceId: knownDevice,
    });
    // A valid one sent in keeps its device id.
    const signInDevice = issueSignInDevice(
      secret,
      folded,
      knownDevice ?? undefined,
    );
    return {
      success: true,
      ...tokens,
      signInDevice,
      message: "Login successful",
    };
  }

  /**
   * Mints a real login session for DEV_AUTH_BYPASS_EMAIL, no password.
   *
   * Exists purely so localhost testing (manual, or an automated browser tool)
   * never has to hold or type a real password. Off unless every condition in
   * `devBypassAllowed` holds — see that function and .env.local for the
   * switches — and the resulting session is a normal, fully-signed JWT with
   * no special handling anywhere else: refresh, /me, /me/role, tenant scoping
   * all work exactly as they do for a password login.
   */
  @Public()
  @Post("dev-bypass-login")
  @HttpCode(HttpStatus.OK)
  async devBypassLogin(
    @Req() req: Request,
    @Body() body?: { lastHouses?: unknown },
  ) {
    if (!devBypassAllowed(req)) {
      throw new BadRequestException("Dev auth bypass is not available");
    }
    const tokens = await this.authService.devBypassLogin(body?.lastHouses);
    return {
      success: true,
      ...tokens,
      message: "Dev bypass session issued",
    };
  }

  /**
   * Closed 2026-09-18. It used to take `restaurantId` and `role` from the
   * request body and write both onto a new user, and the token it returned was
   * scoped to that house in that role. `generateTokens` keeps `users.role` when
   * no `user_restaurant_access` row exists, and nothing downstream re-checks
   * membership, so anyone holding a house's id could mint an owner's token for
   * it. [Corrected 2026-09-18, PR #393's audit, by grep: membership IS
   * re-checked. `MembersService.assertMembership` (members, logs, operating
   * hours), `OrganizationsService.assertCanManageRestaurant` and
   * `resolveRestaurantRole` (15 files) and `TeamService.assertAccess` (5 team
   * files) accept the `users` row when there is no access row, the first two at
   * the `users.role` it names and `assertAccess` only as staff.
   * `AuthService.switchRestaurant` admits any house of the person's
   * organisation. `getUserRoleAtRestaurant` and two inline reads use access rows
   * only. `ProspectsService.accessibleRestaurantIds` adds the token's house to
   * the person's access rows without checking it is among them. The row this
   * route wrote passed those four helpers and
   * `switchRestaurant`. `RolesGuard` gates on
   * `users.role` too: `JwtStrategy.validate` sets `role: user.role ?? payload.role`.
   * The full sweep is v3.0-TECH-DEBT 44.1g.] [Sixth round of PR #393: for a
   * token that names a house, `RolesGuard` now gates on the role in THAT house
   * (`auth/house-role.ts`, v3.0-TECH-DEBT 44.1q), not on `users.role`.]
   * No web or mobile surface called it: a person opens a house through
   * `POST /auth/register/restaurant` and joins one only through an invitation.
   * It answers 410 rather than 404 so a stale client is told where to go.
   */
  // Public by DECISION, not by omission (ADR 0096): it must refuse a caller who has no account yet.
  @Public()
  @Post("register")
  register(): never {
    throw new GoneException(
      "This sign-up route is closed. Open a house at /auth/register/restaurant, or join one through its invitation.",
    );
  }

  @Public()
  @Post("register/account")
  async registerAccount(@Body() dto: RegisterAccountDto) {
    const tokens = await this.authService.registerAccount(dto);
    return {
      success: true,
      ...tokens,
      message: "Account created. Please verify your email.",
    };
  }

  @Public()
  @Post("register/google")
  async registerAccountWithGoogle(@Body() body: RegisterGoogleAccountDto) {
    const tokens = await this.authService.registerAccountWithGoogle(body.token);
    return { success: true, ...tokens, message: "Google account created." };
  }

  @Post("register/house")
  @UseGuards(JwtAuthGuard)
  // An account-only signup (ADR 0213) is a session in no house (ADR 0164);
  // opening its first house is the one way such a session gets one.
  @AllowsNoHouse()
  async createFirstHouse(
    @Req() req: Request & { user: any },
    @Body() dto: CreateFirstHouseDto,
  ) {
    return {
      success: true,
      ...(await this.authService.createFirstHouse(
        req.user.userId,
        dto,
        req.user.authTime ?? null,
      )),
    };
  }

  /**
   * Login with Google OAuth
   */
  // Public by DECISION, not by omission (ADR 0096): sign-in entry point; the Google ID token in the body is the credential.
  @Public()
  @Post("oauth/google")
  async loginWithGoogle(@Body() body: { token: string; lastHouses?: unknown }) {
    this.logger.log("Google OAuth login attempt");
    const tokens = await this.authService.loginWithGoogle(
      body.token,
      body.lastHouses,
    );

    return {
      success: true,
      ...tokens,
      message: "Google login successful",
    };
  }

  /**
   * Login with Microsoft OAuth
   */
  // Public by DECISION, not by omission (ADR 0096): sign-in entry point; the Microsoft ID token in the body is the credential.
  @Public()
  @Post("oauth/microsoft")
  async loginWithMicrosoft(
    @Body() body: { token: string; lastHouses?: unknown },
  ) {
    this.logger.log("Microsoft OAuth login attempt");
    const tokens = await this.authService.loginWithMicrosoft(
      body.token,
      body.lastHouses,
    );

    return {
      success: true,
      ...tokens,
      message: "Microsoft login successful",
    };
  }

  /**
   * Refresh access token
   */
  // Public by DECISION, not by omission (ADR 0096): the access token is expired by the time this is called; the refresh token in the body is the credential.
  // Answers `houseAccessEnded` when the old token's house is no longer one of
  // the person's; the new pair then names no house (ADR 0164, R5).
  @Public()
  @Post("refresh")
  async refresh(@Body() body: { refreshToken: string }, @Req() req: Request) {
    let tokens;
    try {
      tokens = await this.authService.refreshSession(body.refreshToken);
    } catch (err) {
      // F-05: a refused refresh left no line. Logged here, not in the service,
      // so the session logic of refreshAccessToken stays untouched. Only a 401
      // is an auth failure; a read that failed (503) is not.
      if (err instanceof UnauthorizedException) {
        const r: any = err.getResponse();
        logAuthFailure(
          this.logger,
          {
            route: "refresh",
            reason: typeof r === "string" ? r : (r?.code ?? r?.message ?? "refused"),
            ip: clientAddress(req),
          },
          "",
        );
      }
      throw err;
    }

    return {
      success: true,
      ...tokens,
    };
  }

  /**
   * Logout
   */
  @Post("logout")
  @UseGuards(JwtAuthGuard)
  @AllowUnverified() // leaving must never require verifying first
  @AllowsNoHouse() // nor choosing a house
  async logout(
    @Req() req: Request & { user: any },
    @Headers("authorization") authorization?: string,
    // R11-07: the device's refresh token, so it is refused from now on too.
    // Optional -- an older client that sends none still signs out as before.
    @Body("refreshToken") refreshToken?: unknown,
  ) {
    const token = authorization?.startsWith("Bearer ")
      ? authorization.substring("Bearer ".length)
      : undefined;
    await this.authService.logout(req.user.userId, token, refreshToken);

    return {
      success: true,
      message: "Logout successful",
    };
  }

  /**
   * Get current user profile
   */
  @Get("me")
  @UseGuards(JwtAuthGuard)
  // A signed-in read of one's own profile, not a credential attempt, so it is
  // not held to the 10-per-minute-per-IP bucket every other `/auth/` route
  // gets (DD-r108-14). Under that bucket /verify-email's own load, its waiting
  // poll, the tab-shown asks and the read after the code all spend one IP's
  // ten, and the read that follows a verified code came back 429: "verified,
  // but your account could not be loaded". A house on one NAT shares the same
  // ten at app load. The JWT guard is the gate here; this keeps a flood bound.
  @RateLimit({ limit: 100, windowSeconds: 60, keyPrefix: "auth-me" })
  // The web client populates `user` from here and nowhere else. Gate this and
  // an unverified session cannot discover that it is unverified — it just
  // fails to load, which is indistinguishable from a broken login.
  @AllowUnverified()
  // A session in no house must be able to learn that it is in none.
  @AllowsNoHouse()
  async getProfile(@Req() req: Request & { user: any }) {
    const user = await this.authService.getProfileForUser(req.user.userId);
    // The session's house and its role THERE (ADR 0164): the token's house,
    // never the `users` row's, and the role from the person's access row in
    // it, never the account-wide `users.role`. A session in no house reports
    // null for both. The web and the phone read `role` from here in about
    // fifteen places; before this it was `users.role` for every house.
    const restaurantId = req.user.restaurantId ?? null;
    const role = req.user.role ?? null;
    // A dev-bypass session reports ITSELF as verified. The bypass account's
    // `users.email_verified` is false and stays false; ProtectedRoute
    // (apps/web/src/components/ProtectedRoute.tsx:42) reads this field and
    // this field only, so without the override every route on localhost
    // redirects to /verify-email and no page can be opened at all.
    //
    // Three conditions, all re-checked HERE rather than trusted from the
    // token: the session must carry the marker AND this server must not be
    // production AND DEV_AUTH_BYPASS must be on. Any one of them false and
    // the database column stands, so the same token replayed against
    // production reports exactly what the row says.
    const emailVerified =
      req.user.devBypass === true && devBypassEnvEnabled()
        ? true
        : user.emailVerified;
    return {
      success: true,
      user: { ...user, restaurantId, role, emailVerified },
    };
  }

  @Patch("me")
  @UseGuards(JwtAuthGuard)
  @AllowsNoHouse()
  async updateProfile(
    @Req() req: Request & { user: any },
    @Body() body: UpdateProfileDto,
  ) {
    const user = await this.authService.updateProfile(req.user.userId, body);
    // The same house and role `GET /auth/me` reports (ADR 0164).
    return {
      success: true,
      user: {
        ...user,
        restaurantId: req.user.restaurantId ?? null,
        role: req.user.role ?? null,
      },
    };
  }

  @Post("me/password")
  @UseGuards(JwtAuthGuard)
  @AllowsNoHouse()
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Req() req: Request & { user: any },
    @Body() body: ChangePasswordDto,
  ) {
    // ADR 0225: every other session of this person is signed out; this one
    // is kept by the pair returned here, which the client must store (its old
    // tokens are refused from now on).
    const tokens = await this.authService.changePassword(
      req.user.userId,
      body.currentPassword,
      body.newPassword,
      {
        restaurantId: req.user.restaurantId ?? null,
        devBypass: req.user.devBypass === true && devBypassEnvEnabled(),
        // ADR 0229: the kept session carries its auth_time unchanged, as a
        // refresh and a house switch do; a password change is not a sign-in.
        authTime: req.user.authTime ?? null,
      },
    );
    return { success: true, message: "Password updated", ...tokens };
  }

  /**
   * Request a password reset email. Public — the caller is, by definition,
   * someone who cannot authenticate right now.
   *
   * Always returns the same generic response whether or not the email
   * matches an account (enumeration resistance — see
   * AuthService#requestPasswordReset for the reasoning). Per-IP rate limiting
   * via PasswordResetThrottleGuard; per-email cooldown is enforced inside the
   * service, where it can see the row history.
   */
  @Post("request-password-reset")
  @Public()
  @UseGuards(PasswordResetThrottleGuard)
  @HttpCode(HttpStatus.OK)
  async requestPasswordReset(
    @Body() body: RequestPasswordResetDto,
    @Req() req: Request,
  ) {
    // `req.ip` is the socket peer: without `trust proxy` that is Railway's
    // edge, the same for every caller (R11-10).
    await this.authService.requestPasswordReset(
      body.email,
      clientAddress(req),
    );
    return {
      success: true,
      message:
        "If an account exists for that email, a password reset link has been sent.",
    };
  }

  /**
   * Consume a password-reset token and set a new password. Public, same
   * reasoning as request-password-reset — this is how someone regains access
   * without being logged in. Token validity, expiry and single-use are
   * enforced in AuthService#resetPassword.
   */
  @Post("reset-password")
  @Public()
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() body: ResetPasswordDto) {
    await this.authService.resetPassword(body.token, body.newPassword);
    return { success: true, message: "Password has been reset" };
  }

  @Get("me/linked-providers")
  @UseGuards(JwtAuthGuard)
  @AllowsNoHouse()
  async getLinkedProviders(@Req() req: Request & { user: any }) {
    const linkedProviders = await this.authService.getLinkedProviders(
      req.user.userId,
    );
    return { success: true, linkedProviders };
  }

  @Post("me/link/:provider")
  @UseGuards(JwtAuthGuard)
  @AllowsNoHouse()
  @HttpCode(HttpStatus.OK)
  async linkProvider(
    @Req() req: Request & { user: any },
    @Param("provider") provider: string,
    @Body() body: LinkProviderDto,
  ) {
    if (provider !== "google" && provider !== "microsoft") {
      throw new BadRequestException("Unsupported provider");
    }
    const linkedProviders = await this.authService.linkOAuthProvider(
      req.user.userId,
      provider,
      body.token,
    );
    return { success: true, linkedProviders };
  }

  @Delete("me/link/:provider")
  @UseGuards(JwtAuthGuard)
  @AllowsNoHouse()
  async unlinkProvider(
    @Req() req: Request & { user: any },
    @Param("provider") provider: string,
  ) {
    if (provider !== "google" && provider !== "microsoft") {
      throw new BadRequestException("Unsupported provider");
    }
    const linkedProviders = await this.authService.unlinkOAuthProvider(
      req.user.userId,
      provider,
    );
    return { success: true, linkedProviders };
  }

  @Post("me/leave-restaurant")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async leaveRestaurant(
    @Req() req: Request & { user: any },
    @Body() body: LeaveRestaurantDto,
  ) {
    await this.authService.leaveRestaurant(req.user.userId, body.restaurantId);
    return { success: true, message: "Left restaurant" };
  }

  @Delete("me")
  @UseGuards(JwtAuthGuard)
  @AllowUnverified() // deleting an account you cannot verify must stay possible
  @AllowsNoHouse() // and one with no house
  async deleteAccount(@Req() req: Request & { user: any }) {
    await this.authService.deleteAccount(req.user.userId);
    return { success: true, message: "Account deleted" };
  }

  @Get("me/role")
  @UseGuards(JwtAuthGuard)
  @AllowUnverified() // AuthContext fetches this alongside /auth/me on boot
  async getMyRole(
    @Req() req: Request & { user: any },
    @Query("restaurantId") restaurantId?: string,
  ) {
    if (!restaurantId) {
      return { success: true, role: null };
    }
    const role = await this.authService.getUserRoleAtRestaurant(
      req.user.userId,
      restaurantId,
    );
    return { success: true, role };
  }

  @Post("invite/:code/accept")
  @UseGuards(JwtAuthGuard)
  // Someone with no house yet joins one exactly this way.
  @AllowsNoHouse()
  async acceptInviteAsAuthed(
    @Req() req: Request & { user: any },
    @Param("code") code: string,
  ) {
    this.logger.log(
      `Invite accept by authenticated user ${req.user.userId}, code: ${code}`,
    );
    const result = await this.authService.acceptInviteAsExistingUser(
      req.user.userId,
      code,
    );
    return { success: true, ...result };
  }

  /**
   * Verify token (health check for auth)
   */
  @Get("verify")
  @UseGuards(JwtAuthGuard)
  @AllowUnverified() // answers "is this token live?", not "may you use the app?"
  @AllowsNoHouse()
  async verifyToken() {
    return {
      success: true,
      message: "Token is valid",
    };
  }

  /**
   * Path B: open the first house of an account whose address is verified.
   * It no longer creates the account (DD-r104-6): sign up at `register/account`,
   * verify, then open the house here with the password or at `register/house`.
   */
  @Post("register/restaurant")
  @Public()
  // It checks the account's password (validateUser, as sign-in does), so it
  // carries sign-in's limit: 10 a minute per address, and 10 a minute per
  // account however many addresses the tries come from (merge train B2 gate).
  @RateLimit({ limit: 10, windowSeconds: 60, accountField: "email" })
  async registerRestaurant(
    @Body() dto: RegisterRestaurantDto,
    @Req() req: Request,
  ) {
    // No typed email in the log (F-05, as on /auth/login); a refusal is logged
    // by the service, fingerprinted. The password check here shares sign-in's
    // backoff (AuthService#passwordCheckWithBackoff).
    const tokens = await this.authService.registerRestaurant(dto, {
      ip: clientAddress(req),
    });
    // `tokens` is the session pair and the `restaurantId` of the house just opened.
    // There is no `verificationMail`: the address was verified before this door opens.
    return {
      success: true,
      ...tokens,
      message: "Your house is open.",
    };
  }

  /**
   * Preview an invite code — returns org/restaurant info or {valid:false, reason}.
   */
  @Get("invite/:code")
  @Public()
  async getInvitePreview(@Param("code") code: string) {
    return this.authService.getInvitePreview(code);
  }

  /**
   * Generate an invite code for a restaurant. `RolesGuard` only pre-filters on
   * `users.role`, which is global. [Since PR #393's sixth round it pre-filters on
   * the role in the house the token names (`auth/house-role.ts`).] The service reads the inviter's role in the
   * house the body names, the way `MembersService.assertMembership` does (the
   * access row there, or with none a `users` row naming that house), and applies
   * ADR 0162: an owner invites any role, a manager a manager or staff, staff
   * nobody.
   */
  @Post("invite")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("owner", "manager")
  async generateInvite(
    @Req() req: Request & { user: any },
    @Body() dto: InviteDto,
  ) {
    this.logger.log(
      `Invite generation by user ${req.user.userId} for restaurant ${dto.restaurantId}`,
    );
    const result = await this.authService.generateInvite(
      req.user.userId,
      dto.restaurantId,
      dto,
    );
    return { success: true, ...result };
  }

  /**
   * Bring several people at once from /house (onboarding-r113-g2): 1 to 20
   * lines of `{ email?, role }`, with the same guards as `POST /auth/invite`.
   * The service refuses a house the caller holds no role in (403), applies
   * ADR 0162 per line, sends a duplicate address once, reports an existing
   * member instead of inviting them, and answers each line on its own.
   * `invite/:code/accept` has three segments, so the two paths never meet.
   */
  @Post("invite/batch")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("owner", "manager")
  async generateInviteBatch(
    @Req() req: Request & { user: any },
    @Body() dto: InviteBatchDto,
  ) {
    this.logger.log(
      `Batch invite (${dto.people?.length ?? 0}) by user ${req.user.userId} for restaurant ${dto.restaurantId}`,
    );
    const result = await this.authService.generateInviteBatch(
      req.user.userId,
      dto.restaurantId,
      dto.people,
    );
    return { success: true, ...result };
  }

  /**
   * Path A: Join via invite code — creates user linked to restaurant.
   */
  @Post("join")
  @Public()
  // A wrong password refunds the invite, so the code can be retried against a
  // member's account: it carries sign-in's per-account limit too.
  @RateLimit({ limit: 10, windowSeconds: 60, accountField: "email" })
  async joinViaInvite(@Body() dto: JoinViaInviteDto) {
    this.logger.log(`Path A join attempt with code: ${dto.code}`);
    const tokens = await this.authService.joinViaInvite(dto);
    return { success: true, ...tokens, message: "Joined successfully" };
  }

  /**
   * Verify email with the token from the verification email, or with the
   * six-digit code the same email carries (onboarding OB-3, founder /goal
   * 2026-11-07): `{ token }` or `{ code }`, never both.
   *
   * Signed-in only (ADR 0229 fork 12; the founder, 2026-09-28, item 81, "Link
   * needs sign-in (Recommended)"): the link verifies only for a session of
   * the account it was sent for, so it takes the password AND the mailbox. It
   * was `@Public` (ADR 0096: "the one-time token in the body is the
   * credential") until then; the token alone proved the mailbox and verified
   * whatever password sat on the account, a stranger's included. Someone
   * signed out is answered 401 here and the page sends them to sign in, or to
   * the emailed code. Unverified sessions reach it (it is how they verify),
   * and so do sessions in no house.
   */
  @Post("verify-email")
  @UseGuards(JwtAuthGuard)
  @AllowUnverified() // the escape hatch itself: verifying needs no verification
  @AllowsNoHouse()
  // A class DTO, not an inline `{ token: string }`: an inline type erases to
  // `Object` and the global ValidationPipe skips it, so a malformed token
  // reached `.eq("token", ...)` on a uuid column unvalidated.
  async verifyEmail(
    @Req() req: Request & { user: any },
    @Body() dto: VerifyEmailDto,
  ) {
    // The mail's six-digit code (onboarding OB-3) or its link's token; the
    // DTO admits exactly one. Same session rules, same answer.
    const tokens =
      dto.code !== undefined
        ? await this.authService.verifyEmailWithCode(
            dto.code,
            req.user?.userId ?? null,
            req.user?.restaurantId ?? null,
          )
        : await this.authService.verifyEmail(
            dto.token as string,
            req.user?.userId ?? null,
            req.user?.restaurantId ?? null,
          );
    return { success: true, ...tokens, message: "Email verified" };
  }

  /**
   * Resend verification email — rate-limited to 1 per minute. Answers
   * `verificationMail: 'sent' | 'not_sent'` as sign-up does (onboarding OB-3,
   * round 6 #789): `success` means the request was handled, not that a mail
   * left.
   */
  @Post("resend-verification")
  @UseGuards(JwtAuthGuard)
  @AllowUnverified() // the escape hatch itself; gating it would be a trap
  @AllowsNoHouse()
  async resendVerification(@Req() req: Request & { user: any }) {
    const result = await this.authService.resendVerification(
      req.user.userId,
      req.user.email,
      // Exempt from the fork 8 lapse exactly where a refresh is (fork 10).
      req.user.devBypass === true && devBypassEnvEnabled(),
    );
    return { success: true, ...result };
  }

  /**
   * Move an unverified account to the address its owner meant (r104 gap 2,
   * ADR 0390). Session required; the service refuses a verified account.
   */
  @Post("change-unverified-email")
  @UseGuards(JwtAuthGuard)
  @AllowUnverified() // an unverified person is exactly who needs it
  @AllowsNoHouse()
  async changeUnverifiedEmail(
    @Req() req: Request & { user: any },
    @Body() dto: ChangeUnverifiedEmailDto,
  ) {
    const result = await this.authService.changeUnverifiedEmail(
      req.user.userId,
      dto.email,
      req.user.restaurantId ?? null,
    );
    return { success: true, ...result };
  }

  /**
   * Move the session into another of the person's houses, or choose one when
   * it names none (ADR 0164): re-issues the pair for that house. Membership
   * only: an active `user_restaurant_access` row there, nothing else.
   */
  @Post("switch-restaurant")
  @UseGuards(JwtAuthGuard)
  @AllowsTenantChange()
  @AllowsNoHouse() // choosing a house is how a session in none gets one
  async switchRestaurant(
    @Req() req: Request & { user: any },
    @Body() body: { restaurantId: string },
    @Headers("authorization") authorization?: string,
  ) {
    // ADR 0406: the switch stays in the session this access token belongs
    // to. JwtAuthGuard verified this same header before here.
    const tokens = await this.authService.switchRestaurant(
      req.user.userId,
      body.restaurantId,
      req.user.devBypass === true,
      req.user.authTime ?? null,
      this.authService.familyIdOfAccessToken(
        authorization?.startsWith("Bearer ")
          ? authorization.substring("Bearer ".length)
          : undefined,
      ),
    );
    return { success: true, ...tokens };
  }

  /**
   * The person's own houses, for the chooser (ADR 0164, R7): an active
   * membership each, `{ id, name, city }`, sorted by name. No role, no numbers.
   *
   * `accessEnded` answers only when `houses` is empty (null otherwise): true
   * when someone else ended a membership of theirs, so the web shows
   * `/no-access`; false when they never had a house or ended their own (left,
   * or deleted the house they owned), so it sends them straight to
   * `/get-started` (ADR 0164, brackets 2026-09-25; the founder, round 4, item
   * 16, and round 5, item 26). Asked only when needed, so a person with houses
   * pays no extra read.
   */
  @Get("houses")
  @UseGuards(JwtAuthGuard)
  @AllowsNoHouse()
  async houses(@Req() req: Request & { user: any }) {
    // `held`: memberships waiting for this person to accept (ADR 0229 fork 13).
    const [houses, held] = await Promise.all([
      this.authService.memberHouses(req.user.userId),
      this.authService.heldMemberships(req.user.userId),
    ]);
    const accessEnded =
      houses.length === 0
        ? await this.authService.hasEndedMembership(req.user.userId)
        : null;
    return { success: true, houses, held, accessEnded };
  }

  /**
   * Accept a membership an invite join granted before the address was
   * proved (ADR 0229 fork 13; the founder, 2026-09-28, item 82, "Hold until
   * accepted (Recommended)"). Verified sessions only (the default): holding
   * the proof is what makes the acceptance the proven person's. The body names
   * the held membership, not a house, so the tenant check has nothing to
   * compare and this is not a second tenant-change route (ADR 0019); the
   * service accepts only a held row that is this person's.
   */
  @Post("held-memberships/accept")
  @UseGuards(JwtAuthGuard)
  @AllowsNoHouse()
  async acceptHeldMembership(
    @Req() req: Request & { user: any },
    @Body() dto: AcceptHeldMembershipDto,
  ) {
    const result = await this.authService.acceptHeldMembership(
      req.user.userId,
      dto.membershipId,
    );
    return { success: true, ...result };
  }

  /**
   * Check if an email is already registered.
   * Public endpoint for registration form validation.
   */
  @Get("check-email")
  @Public()
  async checkEmail(@Query() query: CheckEmailDto) {
    const exists = await this.authService.checkEmailExists(query.email);
    return {
      available: !exists,
      email: query.email,
    };
  }

  /**
   * Identity-first sign-in: which methods does this identity actually have?
   *
   * Public by necessity — the caller has not signed in yet, that being the
   * point. POST rather than GET so the address stays out of URLs, access logs
   * and proxy caches (`check-email` above predates that rule).
   *
   * Rate-limited to 10 per 10 minutes per IP via the existing `@RateLimit`
   * decorator on the global `RateLimitGuard` (app.module.ts). That is tighter
   * than the 10-per-60s default every `/auth/` route already gets, because
   * this endpoint answers a question about an address a stranger supplied.
   * Enumeration-revealing here is deliberate and argued in ADR 0024; it does
   * not extend to `request-password-reset`, which stays enumeration-safe.
   */
  @Post("sign-in-methods")
  @Public()
  @RateLimit({ limit: 10, windowSeconds: 600, keyPrefix: "sign-in-methods" })
  @HttpCode(HttpStatus.OK)
  async signInMethods(@Body() body: SignInMethodsDto) {
    const result = await this.authService.resolveSignInMethods(body.email);
    return { success: true, ...result };
  }
}

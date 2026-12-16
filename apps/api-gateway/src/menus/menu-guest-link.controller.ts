import { Controller, Delete, Get, Header, HttpCode, HttpException, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Public } from "../auth/decorators/public.decorator";
import { RateLimit } from "../common/rate-limit/rate-limit.guard";
import { TenantGuard } from "../common/tenant/tenant.guard";
import { OrganizationsService } from "../organizations/organizations.service";
import { MenuGuestLinkService } from "./menu-guest-link.service";

/**
 * The house's guest link, for its owners and managers (r111 menu-g1, ADR
 * 0403). Registered BEFORE MenusController: its `GET /menus/:restaurantId`
 * would otherwise take `/menus/guest-link` as a house id.
 */
@ApiTags("menus")
@Controller("menus/guest-link")
@UseGuards(JwtAuthGuard)
export class MenuGuestLinkController {
  constructor(
    private readonly links: MenuGuestLinkService,
    private readonly organizations: OrganizationsService,
  ) {}

  private async manager(restaurantId: string | undefined, userId: string, act: string): Promise<string> {
    if (!restaurantId) {
      throw new HttpException("This session is not attached to a restaurant, so it has no menus.", HttpStatus.BAD_REQUEST);
    }
    await this.organizations.assertCanManageRestaurant(userId, restaurantId, act);
    return restaurantId;
  }

  @Get()
  @ApiOperation({ summary: "The house's guest link for its current menu (owner or manager); link null when it never had one" })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  async get(@CurrentUser("restaurantId") restaurantId: string, @CurrentUser("userId") userId: string) {
    const house = await this.manager(restaurantId, userId, "see the guest link");
    return { link: await this.links.get(house) };
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Make the guest link, or replace it with a new one (the old link stops working at once)" })
  async renew(@CurrentUser("restaurantId") restaurantId: string, @CurrentUser("userId") userId: string) {
    const house = await this.manager(restaurantId, userId, "make a guest link");
    return { link: await this.links.renew(house, userId) };
  }

  @Delete()
  @ApiOperation({ summary: "Turn the guest link off" })
  async revoke(@CurrentUser("restaurantId") restaurantId: string, @CurrentUser("userId") userId: string) {
    const house = await this.manager(restaurantId, userId, "turn off the guest link");
    return { link: await this.links.revoke(house) };
  }
}

/**
 * What a guest sees (r111 menu-g1). No sign-in; the house comes only from the
 * link row the token names. 60 a minute per address. Never cached
 * (`no-store`): a link the owner turns off or replaces stops opening the menu
 * at once (ADR 0403 item 2), and a shared or browser cache would keep serving
 * it for as long as it was allowed to (merge train B2 gate).
 */
@ApiTags("public")
@Controller("public/menus")
export class PublicMenuController {
  constructor(private readonly links: MenuGuestLinkService) {}

  @Get(":token")
  @Public()
  @RateLimit({ limit: 60, windowSeconds: 60, keyPrefix: "public-menu" })
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "The house's current menu for a guest: house name, sections, lines, printed marks and prices in the house money",
    description:
      "Never producer cost, house prices, inventory ids, discarded lines, people or the restaurant id. 404 'This menu is not available right now.' for an unknown or turned-off link or no current menu. state 'updating' and no prices while prices are still being carried to the house. A line's printed options (label, delta_minor in the house money, price_kind; the delta only while the line's prices are sent) are the one other field (r113, ADR 0403 allow-list amended).",
  })
  @ApiResponse({ status: 404, description: "This menu is not available right now." })
  async read(@Param("token") token: string) {
    return this.links.readForGuest(token);
  }
}

/**
 * "See it as guests will" for a kept menu of the house (r115 menu-g2). The
 * same guards as GET /menu-versions/:menuId: any member of the house, the
 * house from the JWT, another house's menu the 404. 30 a minute per person.
 * Names, descriptions, printed marks and menu prices only (GuestMenu): never
 * cost, margin, inventory ids or people.
 */
@ApiTags("menus")
@Controller("menu-versions")
@UseGuards(JwtAuthGuard, TenantGuard)
export class MenuGuestPreviewController {
  constructor(private readonly links: MenuGuestLinkService) {}

  @Get(":menuId/guest-preview")
  @RateLimit({ limit: 30, windowSeconds: 60, keyPrefix: "menu-guest-preview" })
  @ApiOperation({
    summary: "A kept menu as a guest would see it once it is made current -- any member of the house",
    description:
      "r115 menu-g2. The GuestMenu shape of GET /public/menus/:token, state always 'ready', with the house's held locks applied by the same rule. Nothing is written and the live guest link still serves the current menu. 404 for a menu that is not this house's.",
  })
  async preview(@CurrentUser("restaurantId") restaurantId: string, @Param("menuId", new ParseUUIDPipe()) menuId: string) {
    if (!restaurantId) {
      throw new HttpException("This session is not attached to a restaurant, so it has no menus.", HttpStatus.BAD_REQUEST);
    }
    return this.links.previewFor(restaurantId, menuId);
  }
}

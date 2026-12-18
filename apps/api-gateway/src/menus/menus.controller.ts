import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Query,
  ParseUUIDPipe,
  NotFoundException,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { TenantGuard } from "../common/tenant/tenant.guard";
import { OrganizationsService } from "../organizations/organizations.service";
import { MenusService } from "./menus.service";
import { seesRawLine } from "./menu-line-view";
import { blankMenuSheet, menuSheet } from "./menu-sheet";
import { withheldRawText } from "./import-reply-view";
import { ImportMenuDto } from "./dto/import-menu.dto";
import { ImportMenuUrlDto } from "./dto/import-menu-url.dto";
import { AddMenuItemDto } from "./dto/add-menu-item.dto";
import { ReviewMenuItemDto } from "./dto/review-menu-item.dto";
import { SetThresholdDto } from "./dto/set-threshold.dto";
import { UpdateOnboardingProgressDto } from "./dto/update-onboarding-progress.dto";
import { MakeMenuCurrentDto } from "./dto/make-menu-current.dto";
import { ReplaceSectionsDto } from "./dto/replace-sections.dto";
import { RepriceMenuDto } from "./dto/reprice-menu.dto";
import { TillPriceDraftDto } from "./dto/till-price-draft.dto";
import { InboundAddressService } from "../common/orchestrator/inbound-address.service";
import { RateLimit } from "../common/rate-limit/rate-limit.guard";
import { AuthedRateLimit, AuthedRateLimitGuard } from "../common/rate-limit/authed-rate-limit.guard";

/** The two fields of a menu line that are prices (ADR 0193). */
const MENU_PRICE_FIELDS = new Set(["by_glass_price", "bottle_price"]);

@ApiTags("menus")
@Controller("menus")
@UseGuards(JwtAuthGuard)
export class MenusController {
  constructor(
    private readonly menusService: MenusService,
    // ADR 0193, founder 2026-09-21 (answer 1): menu price corrections are an
    // owner's or a manager's, resolved from the house's access rows.
    private readonly organizations: OrganizationsService,
  ) {}

  @Get(":restaurantId")
  @ApiOperation({
    summary:
      "The active menu and its items for a restaurant (the interactive menu's read path)",
    description:
      "Every line says kitchen_line. No line is sent its raw line (the row as the import kept it), whoever reads: no page reads it from this route, and a CSV line is the whole row, cost and supplier cells included. A line whose raw line is kept says raw_line_withheld, and the reply says rawLineWithheld.",
  })
  async getMenu(@Param("restaurantId") restaurantId: string) {
    return this.menusService.getMenu(restaurantId, { rawLine: false });
  }

  @Get(":restaurantId/export.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="menu.csv"')
  @ApiOperation({
    summary: "The current menu as the sheet the menu reader accepts (owner or manager)",
    description:
      "Written with the reader's own column words, so the same sheet read back with no edits is the same menu. A cell that starts with = + - or @ is written as plain text. 404 with its sentence when no menu is current.",
  })
  async exportSheet(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user: { userId?: string },
    @Query("decimal") decimal?: string,
  ) {
    await this.assertSheetRole(user, restaurantId, "download the menu as a sheet");
    const menu = await this.menusService.getMenu(restaurantId, { rawLine: false });
    if (!menu.menuId) {
      throw new NotFoundException("There is no current menu to download yet. Make a menu current first.");
    }
    // ?decimal=comma: semicolons between cells and a comma in a price, as a tr-TR/de-DE Excel saves it.
    return menuSheet(menu.items, { decimal: decimal === "comma" ? "," : "." });
  }

  @Get(":restaurantId/sample.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="menu-sample.csv"')
  @ApiOperation({
    summary: "A blank menu sheet in the shape the menu reader accepts (owner or manager)",
  })
  async sampleSheet(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user: { userId?: string },
  ) {
    await this.assertSheetRole(user, restaurantId, "download the sample menu sheet");
    return blankMenuSheet();
  }

  private async assertSheetRole(user: { userId?: string }, restaurantId: string, what: string) {
    if (!user?.userId) {
      throw new ForbiddenException(`To ${what} this session must name a person, and it names nobody. Nothing was sent.`);
    }
    await this.organizations.assertCanManageRestaurant(user.userId, restaurantId, what);
  }

  @Post("import")
  @ApiOperation({
    summary:
      "Read a menu (scan, CSV or manual) and keep it as its own version, in draft",
    description:
      "ADR 0193 (menu versions): every read with a line is kept -- the source file, the extracted lines, who read it and when, and the optional cadence tag and date. It does NOT become the current menu or touch the house's prices; an owner or manager chooses that with POST /menu-versions/:menuId/make-current. A SCAN is read in the background (founder 2026-11-07): the file and a draft version are kept at once and the reply says reading: true; poll GET /menu-versions/:menuId/read. Several photos in data.images are one menu, one version. The same bytes sent again reopen the read they made (reopened, its lines as they are now), unless readAgain is true, the upload names a cadence or menu date the earlier version does not carry, or that version is retired; two sends of the same file at once make one read. A scan that finds no line, or whose AI spend record cannot be read, ends as a failed read with its sentence. A spreadsheet or typed lines are read at once; one with no line is refused (422) and nothing is kept.",
  })
  async importMenu(
    @Body() dto: ImportMenuDto,
    @CurrentUser() user: { userId: string; restaurantId: string; role?: string | null },
  ) {
    const read = await this.menusService.importMenu(dto, user.userId);
    // ADR 0358 D2: any member may read a menu in, but a line's raw text is the
    // row as the file had it -- for a spreadsheet, the cost and supplier cells
    // too -- so only a role that sees money and suppliers is sent it (the same
    // ROLE_POLICY rule GET /menu-versions/:id follows, menu-line-view.ts).
    return withheldRawText(read, seesRawLine(user.role));
  }

  @Post("import-url")
  @ApiOperation({
    summary: "Read a menu from a web link (owner or manager), kept as its own version, in draft",
    description:
      "DD-r108-66. The gateway fetches the link itself, inside the SSRF fence (menu-url-fetch.ts): https on 443 only, every address of every hop public, at most 3 redirects each checked again, 15 s and 5 MB. A refusal is 422 in the fence's words. A PDF or photo is read as an upload of it; a web page as its visible text (422 when it shows none). The read runs in the background like a scan (reading: true; poll GET /menu-versions/:menuId/read), and the version keeps the link it came from (source_url). The house is the session's; a restaurantId in the body is ignored. Staff are refused (403).",
  })
  async importMenuFromUrl(
    @Body() dto: ImportMenuUrlDto,
    @CurrentUser() user: { userId?: string; restaurantId?: string; role?: string | null },
  ) {
    if (!user?.userId || !user?.restaurantId) {
      throw new ForbiddenException(
        "Reading a menu from a link names the person and the house, and this session names neither. Nothing was read.",
      );
    }
    await this.organizations.assertCanManageRestaurant(user.userId, user.restaurantId, "read a menu from a link");
    const read = await this.menusService.importMenuFromUrl(user.restaurantId, user.userId, dto.url);
    return withheldRawText(read, seesRawLine(user.role));
  }

  @Post("items")
  @ApiOperation({ summary: "Add one wine to a menu during the review step" })
  async addMenuItem(
    @Body() dto: AddMenuItemDto,
    @CurrentUser() user: { userId: string; restaurantId?: string },
  ) {
    // restaurantId comes from the JWT, never the body — dto.menuId names
    // WHICH menu, the caller's own restaurantId is what proves they may
    // write to it (menus.service.ts#addMenuItem, fixed 2026-09-17 alongside
    // this build; see that method's docstring for the gap this closes).
    // Whether the caller may PRICE is resolved here and decided in the
    // service, which alone knows whether the menu is the current one.
    const role =
      user.restaurantId && user.userId
        ? await this.organizations.resolveRestaurantRole(user.userId, user.restaurantId)
        : null;
    return this.menusService.addMenuItem(
      dto,
      user.userId,
      user.restaurantId ?? null,
      role === "owner" || role === "manager",
    );
  }

  @Patch("items/:id")
  @ApiOperation({
    summary:
      "Apply a manager correction to one menu item field of the caller's own house. A price correction also updates the house's own bottle/glass price (ADR 0193)",
  })
  async reviewMenuItem(
    @Param("id") id: string,
    @Body() dto: ReviewMenuItemDto,
    @CurrentUser() user: { userId: string; restaurantId?: string },
  ) {
    // The house comes from the JWT, never the body: this route names no
    // restaurant, so the service scopes the menu line to the caller's own
    // (ADR 0193 -- it used to load the line by id alone).
    //
    // A PRICE correction is an owner's or a manager's (founder, 2026-09-21,
    // answer 1: menu price corrections are owner/manager only, audited -- the
    // correction is on the line's override trail, and on the current menu the
    // house price change is a menu_price_versions row naming the person).
    // Checked before anything is written. Other fields are unchanged.
    //
    // Any other field on a line of the CURRENT menu is the same act: a name
    // change also renames the linked inventory good house-wide. A draft line
    // stays open to staff (the onboarding review).
    const onCurrentMenu =
      !MENU_PRICE_FIELDS.has(dto.fieldName) && user.restaurantId
        ? await this.menusService.lineIsOnCurrentMenu(id, user.restaurantId)
        : false;
    if (MENU_PRICE_FIELDS.has(dto.fieldName) || onCurrentMenu) {
      if (!user.userId || !user.restaurantId) {
        throw new ForbiddenException(
          "A price correction names the person and the house, and this session names neither. Nothing was changed.",
        );
      }
      await this.organizations.assertCanManageRestaurant(
        user.userId,
        user.restaurantId,
        MENU_PRICE_FIELDS.has(dto.fieldName) ? "correct a price on the menu" : "correct a line on the current menu",
      );
    }
    return this.menusService.reviewMenuItem(
      id,
      user.userId,
      user.restaurantId ?? null,
      dto,
    );
  }

  @Patch(":restaurantId/items/:id/discard")
  @ApiOperation({
    summary:
      "Discard one line from the active menu (ADR 0160 sec110 item 7) -- owner or manager only (ADR 0358 D2). Soft remove — status becomes 'discarded', the row is kept",
  })
  async discardMenuItem(
    @Param("restaurantId") restaurantId: string,
    @Param("id") id: string,
    @CurrentUser() user: { userId?: string },
  ) {
    // ADR 0358 D2: taking a line off the menu is an owner's or a manager's.
    // Checked before anything is read or written. The path's house is the
    // session's own (JwtAuthGuard asserts the tenant match).
    if (!user?.userId) {
      throw new ForbiddenException(
        "Discarding a menu line names the person, and this session names nobody. Nothing was changed.",
      );
    }
    await this.organizations.assertCanManageRestaurant(
      user.userId,
      restaurantId,
      "discard a line from the menu",
    );
    return this.menusService.discardMenuItem(restaurantId, id);
  }

  @Get(":restaurantId/discarded")
  @ApiOperation({
    summary:
      "The lines taken off the current menu, names only - owner or manager only, like putting one back (r110 menu-4). The fold on /menu reads this, so the way back survives a reload",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  async listDiscardedLines(@Param("restaurantId") restaurantId: string, @CurrentUser() user: { userId?: string }) {
    if (!user?.userId) {
      throw new ForbiddenException("Reading the lines taken off the menu names the person, and this session names nobody.");
    }
    await this.organizations.assertCanManageRestaurant(user.userId, restaurantId, "see the lines taken off the menu");
    return this.menusService.listDiscardedLines(restaurantId);
  }

  @Patch(":restaurantId/items/:id/restore")
  @ApiOperation({
    summary:
      "Put a discarded line back on the current menu - owner or manager only (r107 menu-4, DD-r106-18). Writes only the line's status; the house's sale state is never touched",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 404, description: "No such line in this restaurant." })
  @ApiResponse({ status: 409, description: "The line is not discarded, or its menu is no longer the current one. Nothing was changed." })
  async restoreMenuItem(
    @Param("restaurantId") restaurantId: string,
    @Param("id") id: string,
    @CurrentUser() user: { userId?: string },
  ) {
    if (!user?.userId) {
      throw new ForbiddenException(
        "Putting a menu line back names the person, and this session names nobody. Nothing was changed.",
      );
    }
    await this.organizations.assertCanManageRestaurant(user.userId, restaurantId, "put a line back on the menu");
    return this.menusService.restoreMenuItem(restaurantId, id);
  }
}

/**
 * The menus a house has read and kept, the current one, and the act of
 * choosing it (ADR 0193; founder, 2026-09-21, answer 7).
 *
 * TENANT SCOPE comes from the signed token (`@CurrentUser("restaurantId")`),
 * never from the path or the body. Reads are for any member of the house;
 * a line's raw line goes only to a role that sees money and suppliers
 * (ROLE_POLICY, menu-line-view.ts), because a CSV line is the whole row.
 * Making a menu current is an owner's or a manager's.
 */
@ApiTags("menus")
@Controller("menu-versions")
@UseGuards(JwtAuthGuard, TenantGuard)
export class MenuVersionsController {
  constructor(
    private readonly menusService: MenusService,
    private readonly organizations: OrganizationsService,
  ) {}

  private house(restaurantId: string | undefined): string {
    if (!restaurantId) {
      throw new HttpException(
        "This session is not attached to a restaurant, so it has no menus.",
        HttpStatus.BAD_REQUEST,
      );
    }
    return restaurantId;
  }

  @Get()
  @ApiOperation({
    summary: "Every menu this house has read, newest first, with the current one and the last one used",
    description: "A failed read is a 500, never an empty history.",
  })
  async list(@CurrentUser("restaurantId") restaurantId: string) {
    return this.menusService.listVersions(this.house(restaurantId));
  }

  @Get(":menuId")
  @ApiOperation({
    summary: "One kept menu of this house and its lines",
    description:
      "Every line says kitchen_line. A line's raw line (the row as the import kept it) is sent only to a role whose ROLE_POLICY row sees money and suppliers (owner, manager, admin by alias). Anyone else gets no such key, raw_line_withheld on a line whose raw line is kept, and rawLineWithheld on the reply.",
  })
  async one(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("role") role: string | null,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    return this.menusService.getVersion(this.house(restaurantId), menuId, { rawLine: seesRawLine(role) });
  }

  @Get(":menuId/read")
  @ApiOperation({
    summary: "Where a background menu read stands, and what it found once done",
    description:
      "state is reading, done or failed (failure says why, in words). When done, reply is what POST /menus/import would have answered had it waited; a line's raw text is sent only to a role that sees money and suppliers (ADR 0358 D2). A read the server stopped hearing from for half an hour is said to have failed.",
  })
  async read(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("role") role: string | null,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    const status = await this.menusService.readStatus(this.house(restaurantId), menuId);
    return status.reply ? { ...status, reply: withheldRawText(status.reply, seesRawLine(role)) } : status;
  }

  @Post(":menuId/read-pages")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: "Read a draft's missed pages again, into the same draft -- owner or manager only",
    description:
      "r114 menu (DD-r113-26). No body. Reads again, from the kept file, only the page ranges the draft's read said it missed (a cut-off reply, a failed range, a reply that was not a list), in the background; GET read-pages says where it stands. A line the draft already has (name, producer, vintage, bottle and glass price) is not added twice. The covered warnings go, and what the re-read missed is added. The draft's other lines are never removed: a failed re-read removes only the lines it added. 404 for another house's menu; 409 in words for the current or a put-away menu, a menu still being read or already being read again, missed pages that name no page range, or a menu with no kept file; 403 for staff.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "Not a draft, still being read, being read again, no page range, or no kept file. Nothing was read." })
  async rereadPages(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "read a menu's missed pages again");
    return this.menusService.rereadMissedPages(house, userId, menuId);
  }

  @Get(":menuId/read-pages")
  @ApiOperation({
    summary: "Where the re-read of a draft's missed pages stands -- any member of the house",
    description:
      "r114 menu. state reading | done | failed | none; missed: the page ranges a re-read would read now; unranged: missed-page warnings with no range; outcome: the last re-read's pages, lines added, lines already on the draft, and its failure in words. 404 for another house's menu.",
  })
  async rereadPagesStatus(@CurrentUser("restaurantId") restaurantId: string, @Param("menuId", new ParseUUIDPipe()) menuId: string) {
    return this.menusService.rereadStatus(this.house(restaurantId), menuId);
  }

  @Get(":menuId/changes")
  @ApiOperation({
    summary: "What the current menu changed from the one it replaced -- any member of the house",
    description:
      "r111 menu-g5. { since, diff }: since is when the menu was made current; diff holds new, changed (price), gone and not-compared lines over every line kind, or null when this menu is not the current one or replaced none. Names and menu prices only: nothing a waiter may not see. A failed read is a 500, never an empty list.",
  })
  async changes(
    @CurrentUser("restaurantId") restaurantId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    return this.menusService.changesFor(this.house(restaurantId), menuId);
  }

  @Get(":menuId/source")
  @ApiOperation({
    summary: "A five-minute link to the kept source file (photo, PDF or CSV) -- owner or manager only",
    description: "403 for anyone but an owner or a manager of the house (ADR 0358 D2). 404 with the stored reason when the source was not kept.",
  })
  async source(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    // ADR 0358 D2: the kept file is the whole menu as sent -- a spreadsheet
    // carries cost and supplier columns -- so a link to it is an owner's or a
    // manager's.
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "open a kept menu file");
    return this.menusService.sourceUrl(house, menuId);
  }

  @Get(":menuId/plan")
  @ApiOperation({
    summary: "What choosing this menu would do, per line and per kind, before anyone chooses it",
    description:
      "ADR 0193 round 3 (L13; the founder, 2026-09-21: \"add a section to that where you can lock price\"). r109 menu-g4: for an owner or manager, each kind also carries margin (at the house price now and at this menu's, against the house's target); for anyone else every margin is null. Per line and per kind: the house price, the menu price and the result (change, unchanged, held_by_lock, blank_kept, blank_never_priced, not_linked, new_wine); for a price that would be replaced, who set it and when; the lock that holds a kind; every open lock whose wine is NOT on this menu (kept, dormant); and a fingerprint that make-current requires. Nothing is written. A failed read is a 500, never a plan with a hole in it.",
  })
  async plan(
    @CurrentUser("restaurantId") restaurantId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
    @CurrentUser("userId") userId?: string,
  ) {
    const house = this.house(restaurantId);
    // r109 menu-g4: margin is cost, and cost is an owner's or a manager's
    // (the advice route's rule). Anyone else reads the plan with every margin null.
    const margin = userId ? await this.organizations.canManageRestaurant(userId, house) : false;
    return this.menusService.planFor(house, menuId, { margin });
  }

  @Patch(":restaurantId/items/:id/sold-out")
  @ApiOperation({
    summary: "Mark a line of the current menu sold out for today, or clear the mark - any member of the house",
    description:
      "r112 menu-g1. Body {soldOut: boolean}. The mark ends at the house's next 05:00 (now + 12 h, said, when the house has no time zone). Setting a live mark again, or clearing no mark, writes nothing (changed: false). 404 for a line that is not this house's; 409 for a line taken off the menu or on a menu that is not current. The guest link says 'Sold out today' on its next read (the guest reply is not cached); the printed menu ignores the mark.",
  })
  @ApiResponse({ status: 403, description: "The caller is not a member of this restaurant." })
  @ApiResponse({ status: 409, description: "The line is not on the current menu. Nothing was changed." })
  async soldOut(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("restaurantId", new ParseUUIDPipe()) pathHouse: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body() body: { soldOut?: unknown },
  ) {
    const house = this.house(restaurantId);
    // TenantGuard already refuses a path house that is not the session's; said again here so this route never trusts the path.
    if (pathHouse !== house) throw new ForbiddenException("That is not this session's restaurant. Nothing was changed.");
    if (typeof body?.soldOut !== "boolean") {
      throw new HttpException("Say soldOut: true to mark the line sold out, or false to put it back. Nothing was changed.", HttpStatus.BAD_REQUEST);
    }
    if (!userId) throw new ForbiddenException("Marking a line sold out names the person, and this session names nobody. Nothing was changed.");
    // D1: any member of the house, not only an owner or manager. A role that
    // cannot be read is not membership; it is said, never taken as a yes.
    let role: string | null;
    try {
      role = await this.organizations.readRestaurantRole(userId, house);
    } catch {
      throw new HttpException("Who you are in this house could not be read just now, so nothing was changed. Try again.", HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!role) throw new ForbiddenException("Only a member of this house can mark a line sold out. Nothing was changed.");
    return this.menusService.setSoldOut(house, id, userId, body.soldOut);
  }

  @Get(":restaurantId/till-prices")
  @ApiOperation({
    summary: "What the till rang for each current line in the last 14 days, beside the menu's price - owner or manager, read-only",
    description:
      "r112 menu-g3. A line is listed only when its modal till price has >= 5 sales and >= 60% share and equals none of its glass, bottle or printed sizes. Prices are integer minor units of the house money. Comps (price <= 0) and voids/refunds (qty <= 0) and voided checks are left out. Pairs by the till's item link to the line's good, else by a name unique on both sides. Reads at most 20 pages of 1000 checks and says so. The till's checks and item links are cached per house for 10 minutes; the menu is read fresh on every call. Only a money with two minor digits is compared; any other says why in reason. Owner or manager only (403 for staff): the reply counts the house's pos_checks, which ROLE_POLICY classes as sales, and staff do not see sales (reading-data-classes.ts). Writes nothing.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  async tillPrices(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("restaurantId", new ParseUUIDPipe()) pathHouse: string,
  ) {
    const house = this.house(restaurantId);
    // TenantGuard refuses another house's path already; said again so the read never trusts the path.
    if (pathHouse !== house) throw new ForbiddenException("That is not this session's restaurant.");
    // What the till rang is the house's sales (pos_checks.* is the `sales` class in ROLE_POLICY) and staff do
    // not see sales, so this is an owner's or a manager's, the same rule the rest of the module applies.
    await this.organizations.assertCanManageRestaurant(userId, house, "read what the till rang");
    return this.menusService.tillPrices(house);
  }

  @Get(":restaurantId/till-coverage")
  @ApiOperation({
    summary: "What the till rang in the last 28 days that no current line has, and the current lines it has not rung - owner or manager, read-only",
    description:
      "r113 menu-g1. tillOnly: till names with >= 5 rings (qty > 0, price > 0, not-voided checks) that pair with no current line by its good or its name, top 10 by rings, tillOnlyMore counts the rest. notCompared: a name ambiguous on either side, never called missing. notRung: current lines with no paired ring, judged only for a kind (kitchen or drink) the till rang at least one paired line of, never for a line on the menu under 14 days, and null (with notRungWhy) when the read stopped at 20 pages of 1000 checks. The till's reads are cached per house for 10 minutes. Owner or manager only (403 for staff): pos_checks are sales under ROLE_POLICY. Writes nothing.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  async tillCoverage(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("restaurantId", new ParseUUIDPipe()) pathHouse: string,
  ) {
    const house = this.house(restaurantId);
    if (pathHouse !== house) throw new ForbiddenException("That is not this session's restaurant.");
    await this.organizations.assertCanManageRestaurant(userId, house, "read what the till rang");
    return this.menusService.tillCoverage(house);
  }

  @Post(":menuId/remove")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Take a failed read off the kept list - owner or manager only",
    description:
      "r105 menu-6. A read whose state is failed is retired (archived with who and when, the file kept), not deleted, and the list leaves it out. 409 for any other read (nothing changed), 404 for another house's menu, 403 for staff.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "The read did not fail. Nothing was changed." })
  async removeFailedRead(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "take a failed read off the list");
    return this.menusService.removeFailedRead(house, menuId, userId);
  }

  @Post(":menuId/read-link-again")
  @HttpCode(HttpStatus.OK)
  // Two bounds, both 6 in 10 minutes: the global limiter runs before the session is known, so it keys on
  // the caller's address; the authed one runs after it and bounds the house, which is who a billed read costs.
  @RateLimit({ limit: 6, windowSeconds: 600, keyPrefix: "menu-link-again" })
  @UseGuards(AuthedRateLimitGuard)
  @AuthedRateLimit({
    limit: 6,
    windowSeconds: 600,
    scope: "restaurant",
    bucket: "menu-link-again",
    message: "This house has checked its menu pages six times in ten minutes. Wait a few minutes, then check again.",
  })
  @ApiOperation({
    summary: "Check the page a kept menu was read from again (owner or manager)",
    description:
      "r114 menu-g1. Fetches the menu's remembered link (source_url) through the SSRF fence again and reads it as POST /menus/import-url does. The same text as a draft or the current menu reopens that read (reopened.readAt): no draft is made and no read is billed. A changed page is a new draft (reading: true). No body. 404 for another house's menu, 403 for staff, 409 for a menu not read from a link, 422 in the fence's words.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "This menu was not read from a link." })
  async readLinkAgain(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @CurrentUser("role") role: string | null,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "read a menu's page again");
    const read = await this.menusService.readLinkAgain(house, userId, menuId);
    return withheldRawText(read, seesRawLine(role));
  }

  @Post(":menuId/restore")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Put a failed read that was taken off the kept list back - owner or manager only",
    description:
      "r107 menu-4 (DD-r106-16). The undo of /remove: the read returns as the failed draft it was. 409 for any menu that was not taken off (nothing changed), 404 for another house's menu, 403 for staff.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "The read was not taken off the list. Nothing was changed." })
  async restoreFailedRead(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "put a failed read back on the list");
    return this.menusService.restoreFailedRead(house, menuId);
  }

  @Post(":menuId/make-current")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Make a kept menu the current one — owner or manager only, naming the plan it was shown",
    description:
      "Requires the fingerprint of GET /menu-versions/:menuId/plan: 400 without it, 409 (nothing changed) when the plan recomputed now differs. Archives the house's current menu (who and when: that is 'the last one used'), stamps this one current, then carries its lines to the house's inventory and prices DATED BY THE CHOICE (an older menu chosen again brings its prices back), except a kind a price lock holds, which is reported and named. A blank price keeps the house's price and flags the line; a line with no price for a wine the house has none for is flagged too. Says per outcome how many lines did what, and names any line whose price failed or was held.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "The plan changed since it was shown. Nothing was changed." })
  async makeCurrent(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
    @Body() dto: MakeMenuCurrentDto,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(
      userId,
      house,
      "choose the current menu",
    );
    return this.menusService.makeCurrent(house, menuId, userId, dto?.fingerprint ?? null);
  }

  @Post(":menuId/reprice")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Move the current menu's prices by a percent into a NEW draft -- owner or manager only",
    description:
      "r108 menu-g9. Copies every live line of the house's current menu into a new draft named '<name>, prices +N%', each chosen section's prices moved by percent and rounded half up to roundTo in whole hundredths; a blank price stays blank, a line priced in another money is copied as it is. The current menu and the house's prices are not touched: they move only when the draft is made current through its plan. 404 for another house's menu, 409 for a menu that is not current, 403 for staff.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "The menu is not the current one. Nothing was made." })
  async reprice(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
    @Body() dto: RepriceMenuDto,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "raise the menu's prices");
    return this.menusService.repriceMenu(house, menuId, userId, dto);
  }

  @Post(":menuId/draft")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Copy the current menu as it is into a NEW draft to edit -- owner or manager only",
    description:
      "r109 menu-g5, 'Edit as a new draft'. Copies every live line of the house's current menu into a new draft named '<name>, draft of <house day>'. Lines are added, corrected or left out there with the existing routes, and the draft is made current through its plan. The current menu and the house's prices are not touched. The draft's read moment is the copy, so a price set by a person after it is listed first in the plan. 404 for another house's menu, 409 for a menu that is not current, 403 for staff.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "The menu is not the current one. Nothing was made." })
  async copyIntoDraft(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "copy the menu into a new draft");
    return this.menusService.copyMenuIntoDraft(house, menuId, userId);
  }

  @Post(":restaurantId/till-prices/draft")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Put the till's prices for the ticked lines into a NEW draft -- owner or manager only",
    description:
      "r113 menu-g2. Body {menuId, lineIds}. The server reads the till's prices again (never from the client) and copies the current menu into a new draft named 'Till prices, <house day>' (sold-out marks are not copied). A ticked line takes the till's price only when it has exactly one price (bottle or glass, no printed sizes); every other ticked line is copied as it is and listed in skipped with the reason. Nothing else changes, and the house's prices move only when the draft is made current through its plan. 403 for staff or another house's path, 404 for another house's menu, 409 when menuId is not the current menu, when the house's money has no two minor digits, or when no ticked line can take a price.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "Not the current menu, a money the till cannot be compared in, or no line can take a price. Nothing was made." })
  async tillPricesIntoDraft(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("restaurantId", new ParseUUIDPipe()) pathHouse: string,
    @Body() dto: TillPriceDraftDto,
  ) {
    const house = this.house(restaurantId);
    if (pathHouse !== house) throw new ForbiddenException("That is not this session's restaurant.");
    await this.organizations.assertCanManageRestaurant(userId, house, "put the till's prices into a draft");
    return this.menusService.tillPricesIntoDraft(house, userId, { menuId: dto.menuId, lineIds: dto.lineIds, deviceZone: dto.deviceZone ?? null });
  }

  @Post(":menuId/replace-sections")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Replace chosen sections of the current menu with a kept read's lines, as a NEW draft -- owner or manager only",
    description:
      "r111 menu-g4. :menuId is a kept read (a draft, not current) of this house. Makes a new draft named '<current name>, <sections> replaced': every current line whose section is not chosen (a line with no section is always kept), then every line of the read. Prices are copied unchanged; nothing existing is written; a second call makes a second draft. 400 with no section, 404 for another house's menu, 409 with no current menu or when :menuId is the current menu, 403 for staff.",
  })
  @ApiResponse({ status: 403, description: "The caller is not an owner or manager of this restaurant." })
  @ApiResponse({ status: 409, description: "No current menu, or :menuId is the current menu. Nothing was made." })
  async replaceSections(
    @CurrentUser("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Param("menuId", new ParseUUIDPipe()) menuId: string,
    @Body() dto: ReplaceSectionsDto,
  ) {
    const house = this.house(restaurantId);
    await this.organizations.assertCanManageRestaurant(userId, house, "replace sections of the current menu");
    return this.menusService.replaceSectionsIntoDraft(house, menuId, userId, dto?.sections ?? []);
  }
}

@ApiTags("onboarding")
@Controller("onboarding")
@UseGuards(JwtAuthGuard)
export class OnboardingController {
  constructor(
    private readonly menusService: MenusService,
    private readonly inboundAddress: InboundAddressService,
    private readonly organizations: OrganizationsService,
  ) {}

  @Get("progress")
  @ApiOperation({
    summary: "The setup of the house this session is in",
    description:
      "Read from the house's own tables every time: a menu read, a menu made current, a supplier, an invite (or, while there is none, the person's own \"No team yet\": no_team_yet). A GET writes nothing. activated = the house has a current menu with a live line. next_steps (goods_listed, goods_counted = an active good someone has counted, mailbox_connected, mailbox_sends = a live Gmail grant to send, mailbox_reads = a live Gmail reading grant AND the house's reading switch on, invoice: none/waiting/checked, money_set = the house states its money) lead past the menu to the house's costs; they never decide completed_at or activated, and a fact whose read failed is null, not false. A person with no setup row still gets the house's setup (id null). A session in no house gets 200 with an empty body (the web reads it as null): this is asked on every page's cold load, and a 404 there is logged by the browser on every route.",
  })
  async getProgress(
    @CurrentUser() user: { userId: string; restaurantId?: string },
  ) {
    // No house: no setup to read is an answer, not an error (merge train B2,
    // onboarding-progress.no-row.http.spec.ts). The service still refuses a
    // houseless read when called directly; the route answers it here.
    if (!user.restaurantId) return null;
    return this.menusService.getOnboardingProgress(
      user.userId,
      user.restaurantId,
    );
  }

  @Patch("progress")
  @ApiOperation({
    summary: "The person's own setup answers: put the checklist away, or \"No team yet\"",
    description:
      "Only the person's own answers are written: checklist_dismissed, and no_team_yet (true stamps no_team_yet_at, which settles the team step while the house has no invite; false takes it back). menu_uploaded, vendor_added and team_member_invited are read from the house and a body that names them changes nothing. Answers the progress read.",
  })
  async updateProgress(
    @Body() dto: UpdateOnboardingProgressDto,
    @CurrentUser() user: { userId: string; restaurantId?: string },
  ) {
    return this.menusService.updateOnboardingProgress(
      user.userId,
      user.restaurantId,
      dto,
    );
  }

  @Patch("threshold")
  @ApiOperation({
    summary:
      "Set the house's default low-stock threshold (an owner or a manager, in the session's house)",
  })
  async setThreshold(
    @Body() dto: SetThresholdDto,
    @CurrentUser() user: { userId: string; restaurantId?: string },
  ) {
    // The house is the session's. A body that names another house is refused,
    // never followed (it used to be taken from the body alone).
    if (!user.restaurantId) {
      throw new ForbiddenException(
        "This session is in no house, so no threshold was set.",
      );
    }
    if (dto.restaurantId && dto.restaurantId !== user.restaurantId) {
      throw new ForbiddenException(
        "That is not the house this session is in. No threshold was set.",
      );
    }
    await this.organizations.assertCanManageRestaurant(
      user.userId,
      user.restaurantId,
      "set the low-stock threshold",
    );
    return this.menusService.setDefaultThreshold(
      user.restaurantId,
      dto.thresholdMin,
    );
  }

  @Get("vendor-email")
  @ApiOperation({
    summary:
      "Get (provisioning if needed) this restaurant's inbound vendor email address",
  })
  async getVendorEmail(@CurrentUser() user: { restaurantId: string }) {
    const address = await this.inboundAddress.addressFor(user.restaurantId);
    return { address };
  }
}

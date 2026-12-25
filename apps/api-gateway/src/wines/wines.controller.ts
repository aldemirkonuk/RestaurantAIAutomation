import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  HttpException,
  HttpStatus,
  Logger,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import { WinesService } from "./wines.service";
import {
  WINE_SEARCH_DEFAULT_LIMIT,
  GetWinesQueryDto,
  WineMetaQueryDto,
  WineSuggestionsQueryDto,
  SimilarWinesQueryDto,
} from "./dto/wines.dto";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { WineSubmissionsService } from "./wine-submissions.service";
import {
  CreateWineSubmissionDto,
  ProcessSubmissionsDto,
  SubmissionListQueryDto,
} from "./dto/wine-submissions.dto";

@ApiTags("wines")
@Controller("wines")
@UseGuards(JwtAuthGuard)
export class WinesController {
  private readonly logger = new Logger(WinesController.name);

  constructor(
    private readonly winesService: WinesService,
    private readonly wineSubmissionsService: WineSubmissionsService,
    private readonly configService: ConfigService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Search wines in master wine library",
    description:
      `Answers one page: ${WINE_SEARCH_DEFAULT_LIMIT} wines unless \`limit\` says otherwise. ` +
      "A full page means there may be more; ask again with `offset`. A list of `ids` is served whole.",
  })
  @ApiResponse({ status: 200, description: "Returns wine list" })
  async searchWines(
    @Query() query: GetWinesQueryDto,
    @CurrentUser() user?: { restaurantId?: string | null },
  ) {
    try {
      // The session's house: another house's own wines (ADR 0130) are not
      // listed, and this house's are marked as its own.
      return await this.winesService.searchWines(query, user?.restaurantId);
    } catch (error) {
      // The service already chose the status: 503 for a failed library read,
      // 400 for a malformed id. Rewriting every failure to 500 hid that, and
      // copying error.message onto the wire published the database's own text.
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `GET /wines failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new HttpException(
        "Failed to fetch wines",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get("meta/categories")
  async getCategories(@CurrentUser() user?: { restaurantId?: string | null }) {
    return await this.winesService.getWineCategories(user?.restaurantId);
  }

  @Get("meta/regions")
  async getRegions(
    @Query() query: WineMetaQueryDto,
    @CurrentUser() user?: { restaurantId?: string | null },
  ) {
    return await this.winesService.getWineRegions(query, user?.restaurantId);
  }

  @Get("meta/countries")
  async getCountries(@CurrentUser() user?: { restaurantId?: string | null }) {
    return await this.winesService.getWineCountries(user?.restaurantId);
  }

  @Get("count")
  @ApiOperation({ summary: "How many titles the wine library holds" })
  async countWines(@CurrentUser() user?: { restaurantId?: string | null }) {
    return await this.winesService.countWines(user?.restaurantId);
  }

  @Get("suggestions")
  async getSuggestions(
    @Query() query: WineSuggestionsQueryDto,
    @CurrentUser() user?: { restaurantId?: string | null },
  ) {
    return await this.winesService.getWineSuggestions(
      query,
      user?.restaurantId,
    );
  }

  @Get(":wineId/similar")
  async getSimilar(
    @Param("wineId") wineId: string,
    @Query() query: SimilarWinesQueryDto,
    @CurrentUser() user?: { restaurantId?: string | null },
  ) {
    return await this.winesService.getSimilarWines(
      wineId,
      query,
      user?.restaurantId,
    );
  }

  @Get(":wineId")
  async getById(
    @Param("wineId") wineId: string,
    @CurrentUser() user?: { restaurantId?: string | null },
  ) {
    // The session's house: another house's own wine reads as not found.
    const wine = await this.winesService.getWineById(
      wineId,
      user?.restaurantId,
    );
    if (!wine) {
      throw new HttpException("Wine not found", HttpStatus.NOT_FOUND);
    }
    return wine;
  }

  @Post("submissions")
  @ApiOperation({ summary: "Submit a wine to master library staging" })
  async submitWine(
    @Body() dto: CreateWineSubmissionDto,
    @CurrentUser() user: { userId: string; restaurantId: string },
  ) {
    return await this.wineSubmissionsService.submitWine(
      user.restaurantId,
      user.userId,
      dto,
    );
  }

  @Get("submissions/list")
  @ApiOperation({ summary: "List this house's master wine submissions" })
  async listSubmissions(
    @Query() query: SubmissionListQueryDto,
    @CurrentUser() user: { userId: string; restaurantId: string },
  ) {
    return await this.wineSubmissionsService.listSubmissions(
      user.restaurantId,
      query.status,
      query.limit,
    );
  }

  /**
   * Process pending submissions (dedup worker), by hand. Runs on its own
   * schedule too (`WineSubmissionsService.scheduledProcessPendingSubmissions`,
   * every five minutes) — the founder's answer of 2026-09-22 (round 6z),
   * verbatim pick (4): "Schedule + admin only (Recommended)".
   *
   * PLATFORM ADMIN ONLY: this route settles `master_wine_library_submissions`
   * rows across every house at once (no `restaurant_id` is read from the
   * caller, and the table itself is shared, not tenant-scoped) — the same
   * shape of gap `ProspectsController.assertPlatformAdmin`
   * (common/orchestrator/prospects.controller.ts) closed for `/triage`, for
   * the same reason: "it crosses houses". Before this any authenticated
   * member of any house could trigger it. Mirrors that gate's allowlist
   * (`PLATFORM_ADMIN_USER_IDS`), fail-closed on an unset or empty list.
   */
  @Post("submissions/process")
  @ApiOperation({ summary: "Process pending submissions (dedup worker); platform admin only" })
  @ApiResponse({ status: 403, description: "The caller is not a platform admin" })
  async processSubmissions(
    @Body() dto: ProcessSubmissionsDto,
    @CurrentUser() user: { userId: string; restaurantId: string },
  ) {
    this.assertPlatformAdmin(user.userId);
    return await this.wineSubmissionsService.processPendingSubmissions(
      dto.limit,
    );
  }

  private assertPlatformAdmin(userId: string): void {
    const allow = (this.configService.get<string>("PLATFORM_ADMIN_USER_IDS") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!allow.length || !allow.includes(userId)) {
      throw new ForbiddenException(
        "Only a platform admin may run the wine-submissions dedup worker by hand; it crosses every house.",
      );
    }
  }
}

import {
  Controller,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { DatabaseService } from "../database/database.service";

type SessionUser = { userId?: string; restaurantId?: string; role?: string };

/**
 * The caller's house, from the verified token and nowhere else (the path names
 * only the sheet). A session that names no house is refused.
 */
function houseOf(user: SessionUser | undefined): string {
  if (!user?.restaurantId) {
    throw new ForbiddenException("This session names no restaurant.");
  }
  return user.restaurantId;
}

/** What the house is told when take_back_goods_import refuses. */
const REFUSALS: Record<string, { status: HttpStatus; words: string }> = {
  P0002: { status: HttpStatus.NOT_FOUND, words: "That sheet is not one of this house's." },
  "55000:already": { status: HttpStatus.CONFLICT, words: "This sheet was already taken back. A sheet can be taken back once only." },
  "55000:old": {
    status: HttpStatus.CONFLICT,
    words: "This sheet is more than 7 days old, so it can no longer be taken back. Remove its goods one by one on Inventory.",
  },
};

/**
 * r115 onboarding-r115-2 (DD-r114-21): take back a sheet of goods.
 *
 * Owner or manager only (RolesGuard is exact, ADR 0164). The house is the
 * token's; a sheet of another house answers 404 from the function itself.
 * take_back_goods_import removes only the goods nothing has touched and
 * names every good it kept, with why.
 */
@ApiTags("Inventory")
@Controller("goods-imports")
@UseGuards(JwtAuthGuard)
export class GoodsImportsController {
  constructor(private readonly db: DatabaseService) {}

  @Post(":importId/take-back")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Take back a sheet of goods (within 7 days)",
    description:
      "Removes the goods the sheet created that were never counted, hold no stock, had no price change and that nothing else points at; keeps the rest. Answers { removed: [{id,name}], kept: [{id,name,why}] }; why is 'counted', 'stock', 'on the menu' or the name of the table that points at the good. The house is the token's, never the path's.",
  })
  async takeBack(
    @Param("importId", new ParseUUIDPipe()) importId: string,
    @CurrentUser() user?: SessionUser,
  ) {
    const restaurantId = houseOf(user);
    const { data, error } = await this.db.getClient().rpc("take_back_goods_import", {
      p_import: importId,
      p_restaurant: restaurantId,
      p_actor: user?.userId ?? null,
    });
    if (error) {
      const code = (error as { code?: string }).code ?? "";
      const msg = String((error as { message?: string }).message ?? "");
      const key =
        code === "55000" ? (msg.includes("already") ? "55000:already" : "55000:old") : code;
      const refusal = REFUSALS[key];
      if (refusal) throw new HttpException(refusal.words, refusal.status);
      throw new HttpException(
        "The sheet could not be taken back just now. Nothing was removed. Try again.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const out = (data ?? {}) as { removed?: unknown; kept?: unknown };
    return {
      removed: Array.isArray(out.removed) ? out.removed : [],
      kept: Array.isArray(out.kept) ? out.kept : [],
    };
  }
}

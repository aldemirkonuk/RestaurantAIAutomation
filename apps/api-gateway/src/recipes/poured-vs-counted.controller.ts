import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { PouredVsCountedService } from "./poured-vs-counted.service";

/**
 * What the drinks poured against what was counted, per good (r114
 * drinks-r114-1), for owners and managers: it carries money. The house in the
 * path is checked by `JwtAuthGuard` (assertTenantMatch), so another house's
 * caller is a 403.
 */
@ApiTags("recipes")
@Controller("recipes")
@UseGuards(JwtAuthGuard, RolesGuard)
export class PouredVsCountedController {
  constructor(private readonly poured: PouredVsCountedService) {}

  @Get(":restaurantId/drinks/poured-vs-counted")
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Per good a drink draws: counted use between two counts against what the book took off, the gap in its unit and at cost, or why it is withheld (owner/manager); writes nothing",
  })
  read(@Param("restaurantId", ParseUUIDPipe) restaurantId: string) {
    return this.poured.read(restaurantId);
  }
}

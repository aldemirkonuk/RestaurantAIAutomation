import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
  UnauthorizedException,
  Logger,
  ParseUUIDPipe,
} from "@nestjs/common";
import {
  LocationUpdateReceipt,
  OrganizationsService,
  RestaurantBranch,
  RestaurantChain,
} from "./organizations.service";
import { UpdateLocationDto } from "./dto/update-location.dto";
import { CreateChainDto } from "./dto/create-chain.dto";
import { RenameChainDto } from "./dto/rename-chain.dto";
import { CreateLocationDto } from "./dto/create-location.dto";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { Request } from "express";
import { AllowsNoHouse } from "../common/tenant/allows-no-house.decorator";
import { StartedHouse, StartHouseFromService } from "./start-house-from.service";

interface AuthenticatedUser {
  userId: string;
}

@Controller("organizations")
@UseGuards(JwtAuthGuard)
@UsePipes(new ValidationPipe({ whitelist: true }))
export class OrganizationsController {
  private readonly logger = new Logger(OrganizationsController.name);

  constructor(
    private readonly organizationsService: OrganizationsService,
    private readonly startHouseFrom: StartHouseFromService,
  ) {}

  // The person's own memberships: the switcher's list, and harmless to a
  // session that has not chosen a house yet (ADR 0164, R4).
  @Get("branches")
  @AllowsNoHouse()
  async getBranches(
    @Req() req: Request & { user: AuthenticatedUser },
  ): Promise<RestaurantBranch[]> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    this.logger.debug(`Fetching branches for user ${userId}`);
    return this.organizationsService.getBranchesForUser(userId);
  }

  @Get("chains")
  async getChains(
    @Req() req: Request & { user: AuthenticatedUser },
  ): Promise<RestaurantChain[]> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    this.logger.debug(`Fetching chains for user ${userId}`);
    return this.organizationsService.getChainsForUser(userId);
  }

  @Post("chains")
  async createChain(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body() body: CreateChainDto,
  ): Promise<RestaurantChain> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    this.logger.debug(`Creating chain '${body.name}' for user ${userId}`);
    return this.organizationsService.createChain(userId, body);
  }

  @Patch("chains/:id")
  async renameChain(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param("id") id: string,
    @Body() body: RenameChainDto,
  ): Promise<void> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    return this.organizationsService.renameChain(userId, id, body.name);
  }

  @Delete("chains/:id")
  async deleteChain(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param("id") id: string,
  ): Promise<void> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    return this.organizationsService.deleteChain(userId, id);
  }

  // The receipt is returned rather than swallowed (ADR 0289): when the state
  // or country moved, it says whether the settings log recorded who moved it.
  @Patch("locations/:id")
  async updateLocation(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param("id") id: string,
    @Body() body: UpdateLocationDto,
  ): Promise<LocationUpdateReceipt> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    return this.organizationsService.updateLocation(userId, id, {
      chainId: body.chainId,
      name: body.name,
      city: body.city,
      email: body.email,
      phone: body.phone,
      country: body.country,
      stateProvince: body.stateProvince,
    });
  }

  @Get("locations/:id")
  async getLocation(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param("id") id: string,
  ) {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    return this.organizationsService.getLocation(userId, id);
  }

  @Post("locations")
  async createLocation(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body() body: CreateLocationDto,
  ): Promise<{ id: string; name: string }> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    this.logger.debug(`Creating location '${body.name}' for user ${userId}`);
    return this.organizationsService.createLocation(userId, body);
  }

  // onboarding-r113-4: the new house starts from another of its organisation
  // (goods, current menus, vendor links; never stock, costs, counts or pars).
  @Post("locations/:newId/start-from/:sourceId")
  async startFrom(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param("newId", new ParseUUIDPipe()) newId: string,
    @Param("sourceId", new ParseUUIDPipe()) sourceId: string,
  ): Promise<StartedHouse> {
    const userId: string = (req.user as AuthenticatedUser)?.userId;
    if (!userId) throw new UnauthorizedException("Missing user identity");
    return this.startHouseFrom.start(userId, newId, sourceId);
  }
}

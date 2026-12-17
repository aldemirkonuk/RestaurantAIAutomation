import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { lookupRestaurantRole } from "./organizations.service";
import { ORG_OWNER } from "./org-role";

/** What the new house now holds, as start_house_from answered. */
export interface StartedHouse {
  goods: number;
  menus: number;
  menuLines: number;
  linesWithoutGood: number;
  vendors: number;
  pricesCopied: boolean;
  pricesLeftUnset: boolean;
}

/**
 * onboarding-r113-4 (DD-r112-26): a new house starts from another house of the
 * same organisation: its goods, current menus and vendor links, in one
 * transaction (start_house_from). Never stock, lots, costs, counts, orders,
 * people or pars.
 *
 * Who may: an owner of the organisation (ADR 0164, the role that may open the
 * new house) who is also an owner or manager of the house copied from. A
 * person who may open a house must not read another house's menu and goods
 * through it unless they could read them there.
 */
@Injectable()
export class StartHouseFromService {
  private readonly logger = new Logger(StartHouseFromService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  async start(userId: string, targetId: string, sourceId: string): Promise<StartedHouse> {
    if (targetId === sourceId) {
      throw new BadRequestException("A house cannot start from itself.");
    }
    const db = this.databaseService.supabase;

    const { data: houses, error: housesError } = await db
      .from("restaurants")
      .select("id, organization_id")
      .in("id", [targetId, sourceId]);
    if (housesError) {
      this.logger.error(`start-from could not read the houses: ${housesError.message}`);
      throw new ServiceUnavailableException("The two houses could not be read just now. Nothing was copied; try again.");
    }
    const orgOf = new Map<string, string | null>(
      (houses ?? []).map((h: { id: string; organization_id: string | null }) => [h.id, h.organization_id]),
    );
    if (!orgOf.has(targetId) || !orgOf.has(sourceId)) {
      throw new NotFoundException("One of the two houses was not found.");
    }
    const org = orgOf.get(targetId);
    if (!org || orgOf.get(sourceId) !== org) {
      throw new ForbiddenException("A house can only start from another house of the same organisation.");
    }

    const { data: orgRow, error: orgError } = await db
      .from("organization_members")
      .select("role")
      .eq("user_id", userId)
      .eq("organization_id", org)
      .maybeSingle();
    if (orgError) {
      this.logger.error(`start-from could not read ${userId}'s organisation role: ${orgError.message}`);
      throw new ServiceUnavailableException("Who owns this organisation could not be confirmed. Nothing was copied; try again.");
    }
    if ((orgRow as { role?: string } | null)?.role !== ORG_OWNER) {
      throw new ForbiddenException("Only an owner of the organisation can start a new house from another.");
    }

    const { role, readError } = await lookupRestaurantRole(db, userId, sourceId);
    if (readError) {
      this.logger.error(`start-from could not read ${userId}'s role at ${sourceId}: ${readError}`);
      throw new ServiceUnavailableException("Your role in the house to copy could not be read. Nothing was copied; try again.");
    }
    const sourceRole = role ? role.trim().toLowerCase() : null;
    if (sourceRole !== "owner" && sourceRole !== "manager") {
      throw new ForbiddenException("Only an owner or a manager of the house to copy can start another house from it.");
    }

    const { data, error } = await db.rpc("start_house_from", {
      p_target: targetId,
      p_source: sourceId,
      p_actor: userId,
    });
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "P0409") {
        throw new ConflictException("The new house already has goods or a menu, so nothing was copied into it.");
      }
      if (code === "P0403") {
        throw new ForbiddenException("A house can only start from another house of the same organisation.");
      }
      if (code === "P0404") throw new NotFoundException("One of the two houses was not found.");
      this.logger.error(`start_house_from failed: ${error.message}`);
      throw new ServiceUnavailableException("The new house could not be started just now. Nothing was copied; try again.");
    }
    return data as StartedHouse;
  }
}

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RecipesService } from "./recipes.service";
import { DishesService } from "./dishes.service";
import { CreateDishDto, PreviewCostDto, SaveRecipeDto, SetYieldDto, ShelfMatchDto, TakeMenuPricesDto, TakeOffMenuDto, UpdateDishDto } from "./dto/recipes.dto";
import { AddMenuDishesDto } from "./dto/menu-dishes.dto";

/**
 * A dish and its recipe (ADR 0366), on the drinks' recipe routes. Every route
 * names the house, so `assertTenantMatch` inside `JwtAuthGuard` refuses
 * another house's caller. Owners and managers write; anyone in the house
 * reads, and a role that does not see money reads no price and no cost.
 */
@ApiTags("recipes")
@Controller("recipes")
@UseGuards(JwtAuthGuard)
export class DishesController {
  constructor(
    private readonly recipes: RecipesService,
    private readonly dishes: DishesService,
  ) {}

  @Get(":restaurantId/dishes")
  @ApiOperation({ summary: "The house's dishes by name, section and price (their figures are GET dishes/figures)" })
  listDishes(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @CurrentUser() user: { role?: string } | undefined) {
    return this.dishes.listDishes(restaurantId, user?.role);
  }

  // Declared before `dishes/:dishId`, which would otherwise take "figures" for a dish id.
  @Get(":restaurantId/dishes/figures")
  @ApiOperation({ summary: "Every dish on the house's list with its cost a plate and allergens (no cost for a role without money)" })
  dishFigures(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.dishFigures(restaurantId, user?.role);
  }

  @Post(":restaurantId/dishes")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Add a dish (owner/manager); 409 when the house already has one by that name" })
  createDish(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Body() dto: CreateDishDto) {
    return this.dishes.createDish(restaurantId, dto);
  }

  @Post(":restaurantId/dishes/take-menu-prices")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Set each named dish's price to the one price the current menu gives it (owner/manager); says which dishes changed and why each other was left",
  })
  takeMenuPrices(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Body() dto: TakeMenuPricesDto) {
    return this.dishes.takeMenuPrices(restaurantId, dto.ids);
  }

  @Post(":restaurantId/dishes/take-off-menu")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Take the named dishes off the list when the current menu prints no line of their name (owner/manager); says which came off and why each other was left",
  })
  takeOffMenu(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Body() dto: TakeOffMenuDto) {
    return this.dishes.takeOffMenu(restaurantId, dto.ids);
  }

  @Get(":restaurantId/dishes/from-menu")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "The current menu's dishes not on the list yet, with the menu's section and price (owner/manager)" })
  menuDishes(@Param("restaurantId", ParseUUIDPipe) restaurantId: string) {
    return this.dishes.menuDishes(restaurantId);
  }

  @Post(":restaurantId/dishes/from-menu")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Put the named menu dishes on the list (owner/manager); a name no longer offered is said, never made" })
  addMenuDishes(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Body() dto: AddMenuDishesDto) {
    return this.dishes.addMenuDishes(restaurantId, dto.names);
  }

  @Get(":restaurantId/drinks/from-menu")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "The current menu's cocktails not on the cocktail list yet, with the menu's section and price (owner/manager)" })
  menuDrinks(@Param("restaurantId", ParseUUIDPipe) restaurantId: string) {
    return this.dishes.menuDrinks(restaurantId);
  }

  @Post(":restaurantId/drinks/from-menu")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Put the named menu cocktails on the list in one write (owner/manager); a name no longer offered is said, never made" })
  addMenuDrinks(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Body() dto: AddMenuDishesDto) {
    return this.dishes.addMenuDrinks(restaurantId, dto.names);
  }

  @Patch(":restaurantId/dishes/:dishId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Change a dish's name, section, price or description (owner/manager)" })
  updateDish(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
    @Body() dto: UpdateDishDto,
  ) {
    return this.dishes.updateDish(restaurantId, dishId, dto);
  }

  @Patch(":restaurantId/dishes/:dishId/yield")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Set what one batch of a house-made component makes (owner/manager); every drink or dish that draws it is priced again from this figure",
  })
  setYield(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
    @Body() dto: SetYieldDto,
  ) {
    return this.dishes.setYield(restaurantId, dishId, dto);
  }

  @Delete(":restaurantId/dishes/:dishId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Take a dish off the house's list (owner/manager); its recipe versions are kept" })
  removeDish(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Param("dishId", ParseUUIDPipe) dishId: string) {
    return this.dishes.removeDish(restaurantId, dishId);
  }

  @Get(":restaurantId/dishes/:dishId")
  @ApiOperation({ summary: "A dish's current recipe, its lines, its cost a plate and what is in a plate" })
  getDishRecipe(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.recipes.getDishRecipe(restaurantId, dishId, user?.role);
  }

  @Get(":restaurantId/dishes/:dishId/drawn-by")
  @ApiOperation({ summary: "The dishes and drinks whose current recipe draws this house-made component, up to 3 levels (no money)" })
  drawnBy(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Param("dishId", ParseUUIDPipe) dishId: string) {
    return this.dishes.drawnBy(restaurantId, dishId);
  }

  @Get(":restaurantId/dishes/:dishId/versions")
  @ApiOperation({ summary: "Every saved version of a dish's recipe, newest first" })
  listDishVersions(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
  ) {
    return this.recipes.listDishVersions(restaurantId, dishId);
  }

  @Get(":restaurantId/dishes/:dishId/versions/:versionId")
  @ApiOperation({ summary: "One earlier version of a dish's recipe, at today's prices" })
  readDishVersion(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.recipes.readDishVersion(restaurantId, dishId, versionId, user?.role);
  }

  @Put(":restaurantId/dishes/:dishId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Save a new version of a dish's recipe (owner/manager); 409 when someone saved first" })
  saveDishRecipe(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
    @Body() dto: SaveRecipeDto,
    @CurrentUser() user: { userId?: string } | undefined,
  ) {
    return this.recipes.saveDishRecipe(restaurantId, dishId, user?.userId ?? null, dto);
  }

  @Post(":restaurantId/dishes/:dishId/cost-preview")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "What an unsaved dish draft would cost a plate (owner/manager); writes nothing" })
  previewDishCost(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
    @Body() dto: PreviewCostDto,
  ) {
    return this.recipes.previewDishCost(restaurantId, dishId, dto);
  }

  @Get(":restaurantId/items/:itemId/dishes")
  @ApiOperation({ summary: "The dishes whose current recipe uses a shelf item, each with its figures" })
  dishesUsingItem(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("itemId", ParseUUIDPipe) itemId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.dishesUsingItem(restaurantId, itemId, user?.role);
  }

  @Get(":restaurantId/items/:itemId/try-cost")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Every recipe using a good, priced at the house's costs and at a cost to try a unit of the good (owner/manager); stores nothing" })
  tryCost(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("itemId", ParseUUIDPipe) itemId: string,
    @Query("unitCost") unitCost: string | undefined,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.tryCost(restaurantId, itemId, unitCost, user?.role);
  }

  @Get(":restaurantId/items/:itemId/drinks")
  @ApiOperation({ summary: "The house's drinks whose current recipe uses a shelf item, each with its figures" })
  drinksUsingItem(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("itemId", ParseUUIDPipe) itemId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.drinksUsingItem(restaurantId, itemId, user?.role);
  }

  @Get(":restaurantId/drinks/figures")
  @ApiOperation({ summary: "Every drink on the house's list with its cost a serve at today's prices (no cost for a role without money)" })
  drinkFigures(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.drinkFigures(restaurantId, user?.role);
  }

  @Get(":restaurantId/drinks/menu-class")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Each till drink classed Star, Plowhorse, Puzzle or Dog from the last 30 days (owner/manager); every unknown is said, never classed" })
  drinkMenuClass(@Param("restaurantId", ParseUUIDPipe) restaurantId: string) {
    return this.dishes.drinkMenuClass(restaurantId);
  }

  @Get(":restaurantId/drinks/cards")
  @ApiOperation({ summary: "Every drink with a current recipe as one printable card, for the spec book; carries no money for any role" })
  drinkCards(@Param("restaurantId", ParseUUIDPipe) restaurantId: string) {
    return this.dishes.drinkCards(restaurantId);
  }

  @Get(":restaurantId/cocktails/:cocktailId/sold-through")
  @ApiOperation({ summary: "Where a drink is sold: current menu lines, till buttons (no money; price only for a role that sees money)" })
  cocktailSoldThrough(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("cocktailId", ParseUUIDPipe) cocktailId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.soldThrough(restaurantId, "drink", cocktailId, user?.role);
  }

  @Get(":restaurantId/dishes/:dishId/sold-through")
  @ApiOperation({ summary: "Where a dish is sold: current menu lines; a till button cannot sell a dish yet" })
  dishSoldThrough(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("dishId", ParseUUIDPipe) dishId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.soldThrough(restaurantId, "dish", dishId, user?.role);
  }

  @Get(":restaurantId/drinks/spend-by-good")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Where the drinks money goes: goods ranked by what the drinks that poured them cost over 30 house days (owner/manager)" })
  drinkSpendByGood(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @CurrentUser() user: { role?: string } | undefined) {
    return this.dishes.drinkSpendByGood(restaurantId, user?.role);
  }

  @Get(":restaurantId/cocktails/:cocktailId/sold")
  @ApiOperation({ summary: "A drink's till sales over the last 30 house days: serves sold and given by day, quantities only" })
  drinkSold(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @Param("cocktailId", ParseUUIDPipe) cocktailId: string,
  ) {
    return this.dishes.drinkSold(restaurantId, cocktailId);
  }

  @Get(":restaurantId/menu-prices")
  @ApiOperation({ summary: "The current menu's price for each dish and drink of the same name (nothing for a role without money)" })
  menuPrices(
    @Param("restaurantId", ParseUUIDPipe) restaurantId: string,
    @CurrentUser() user: { role?: string } | undefined,
  ) {
    return this.dishes.menuPrices(restaurantId, user?.role);
  }

  @Post(":restaurantId/shelf/match")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Pasted recipe labels matched to shelf items by exact name (owner/manager); writes nothing" })
  matchShelf(@Param("restaurantId", ParseUUIDPipe) restaurantId: string, @Body() dto: ShelfMatchDto) {
    return this.dishes.matchShelf(restaurantId, dto.labels);
  }
}

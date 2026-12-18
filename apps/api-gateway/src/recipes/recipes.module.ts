import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module";
import { AuthModule } from "../auth/auth.module";
import { RecipesController } from "./recipes.controller";
import { RecipesService } from "./recipes.service";
import { DishesController } from "./dishes.controller";
import { DishesService } from "./dishes.service";
import { LooseLinesController } from "./loose-lines.controller";
import { LooseLinesService } from "./loose-lines.service";
import { DrinkPhotoController } from "./drink-photo.controller";
import { DrinkPhotoService } from "./drink-photo.service";
import { PouredVsCountedController } from "./poured-vs-counted.controller";
import { PouredVsCountedService } from "./poured-vs-counted.service";

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [RecipesController, DishesController, LooseLinesController, DrinkPhotoController, PouredVsCountedController],
  providers: [RecipesService, DishesService, LooseLinesService, DrinkPhotoService, PouredVsCountedService],
  // r113: the receipts preview prices a drink through the sheet's own derivation.
  // r113 inventory g3: the item drawer's menu reach reads which recipes use a good.
  exports: [RecipesService, DishesService],
})
export class RecipesModule {}

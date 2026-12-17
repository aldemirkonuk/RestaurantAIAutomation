import { Module, forwardRef } from "@nestjs/common";
import { InventoryController } from "./inventory.controller";
import { GoodsImportsController } from "./goods-imports.controller";
import { InventoryService } from "./inventory.service";
import { PhotoCountService } from "./photo-count.service";
import { AuctionLotRecordsService } from "./auction-lot-records.service";
import { ItemDetailController, ITEM_DETAIL_PROVIDERS } from "./item-detail.controller";
import { AuthModule } from "../auth/auth.module";
import { OrchestratorModule } from "../common/orchestrator/orchestrator.module";
import { NotificationsModule } from "../notifications/notifications.module";
// WinesModule exports WineSubmissionsService, which the bulk receive path uses to
// resolve-or-create library wines. WinesModule does not import InventoryModule, so
// this is a plain import rather than a forwardRef.
import { WinesModule } from "../wines/wines.module";
// ADR 0193: the PATCH's price fields are an owner/manager act
// (`assertCanManageRestaurant`). OrganizationsModule imports only Database and
// Auth, so this adds no cycle.
import { OrganizationsModule } from "../organizations/organizations.module";
// r113 inventory g3: the menu reach reads DishesService.ownersOfItem.
// RecipesModule imports only Database and Auth, so this adds no cycle.
import { RecipesModule } from "../recipes/recipes.module";

@Module({
  imports: [
    AuthModule,
    OrchestratorModule,
    forwardRef(() => NotificationsModule),
    WinesModule,
    OrganizationsModule,
    RecipesModule,
  ],
  controllers: [InventoryController, ItemDetailController, GoodsImportsController],
  providers: [InventoryService, PhotoCountService, AuctionLotRecordsService, ...ITEM_DETAIL_PROVIDERS],
  exports: [InventoryService],
})
export class InventoryModule {}

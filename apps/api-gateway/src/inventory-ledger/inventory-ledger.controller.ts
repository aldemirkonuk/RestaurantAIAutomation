import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiParam,
  ApiQuery,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { withoutCost } from "./ledger-cost-view";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { InventoryLedgerService } from "./inventory-ledger.service";
import { WithholdCostFromStaffInterceptor } from "../inventory/inventory-cost-for-role";
import {
  CreateInventoryTransactionDto,
  GetTransactionsQueryDto,
  GetBalanceAtQueryDto,
  InventoryTransactionResponseDto,
  TransactionsListResponseDto,
  InventoryBalanceResponseDto,
  TransactionSummaryResponseDto,
  BulkTransactionDto,
  BulkTransactionResponseDto,
  StockType,
  ReconcileResultDto,
} from "./dto/inventory-ledger.dto";

@ApiTags("inventory-ledger")
@Controller("inventory-ledger")
@UseGuards(JwtAuthGuard, RolesGuard)
// A ledger line's unit and total cost are an owner's and a manager's; staff
// read the movements (inventory-cost-for-role.ts).
@UseInterceptors(WithholdCostFromStaffInterceptor)
export class InventoryLedgerController {
  private readonly logger = new Logger(InventoryLedgerController.name);

  constructor(private readonly ledgerService: InventoryLedgerService) {}

  // ==========================================================================
  // TRANSACTIONS
  // ==========================================================================

  // Owners and managers only (ADR 0315, mount-line fix a). This route writes
  // any movement its caller names, a write-off (waste, comp, return) among
  // them, and a write-off is for owners and managers. The routes staff do use
  // stay open: a count is `inventory/:id/reconcile` below, and a pour is
  // `POST /inventory/:id/pour`.
  @Post("transactions")
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Record a new inventory transaction" })
  @ApiResponse({
    status: 201,
    description: "Transaction recorded",
    type: InventoryTransactionResponseDto,
  })
  async createTransaction(
    @Body() dto: CreateInventoryTransactionDto,
    @CurrentUser() user: { userId: string; restaurantId: string },
  ): Promise<InventoryTransactionResponseDto> {
    try {
      return await this.ledgerService.createTransaction(
        user.restaurantId,
        user.userId,
        dto,
      );
    } catch (error) {
      this.logger.error({
        message: "Create transaction failed",
        userId: user.userId,
        restaurantId: user.restaurantId,
        error: error.message,
      });

      if (error.message?.includes("Insufficient stock")) {
        throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
      }
      // What the service refused in words (another house's item 403, a zero
      // quantity 400, a spent key 409) keeps its own status.
      if (error instanceof HttpException) throw error;

      throw new HttpException(
        error.message || "Failed to create transaction",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post("transactions/bulk")
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Record multiple inventory transactions" })
  @ApiResponse({
    status: 201,
    description: "Transactions recorded",
    type: BulkTransactionResponseDto,
  })
  async createBulkTransactions(
    @Body() dto: BulkTransactionDto,
    @CurrentUser() user: { userId: string; restaurantId: string },
  ): Promise<BulkTransactionResponseDto> {
    try {
      return await this.ledgerService.createBulkTransactions(
        user.restaurantId,
        user.userId,
        dto,
      );
    } catch (error) {
      this.logger.error({
        message: "Bulk transaction failed",
        userId: user.userId,
        error: error.message,
      });
      throw new HttpException(
        error.message || "Failed to create bulk transactions",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get("transactions")
  @ApiOperation({ summary: "List inventory transactions with filters" })
  @ApiResponse({
    status: 200,
    description: "Returns transactions list",
    type: TransactionsListResponseDto,
  })
  async listTransactions(
    @Query() query: GetTransactionsQueryDto,
    @CurrentUser() user: { userId: string; restaurantId: string; role?: string | null },
  ): Promise<TransactionsListResponseDto> {
    try {
      const list = await this.ledgerService.listTransactions(
        user.restaurantId,
        query,
      );
      return {
        ...list,
        transactions: list.transactions.map((t) => withoutCost(t, user)),
      };
    } catch (error) {
      this.logger.error({
        message: "List transactions failed",
        userId: user.userId,
        error: error.message,
      });
      if (error instanceof HttpException) throw error;
      throw new HttpException(
        error.message || "Failed to list transactions",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get("transactions/:transactionId")
  @ApiOperation({ summary: "Get a specific transaction" })
  @ApiParam({ name: "transactionId", description: "Transaction ID" })
  @ApiResponse({
    status: 200,
    description: "Returns the transaction",
    type: InventoryTransactionResponseDto,
  })
  async getTransaction(
    @Param("transactionId") transactionId: string,
    @CurrentUser() user: { userId: string; restaurantId: string; role?: string | null },
  ): Promise<InventoryTransactionResponseDto> {
    try {
      return withoutCost(
        await this.ledgerService.getTransaction(user.restaurantId, transactionId),
        user,
      );
    } catch (error) {
      this.logger.error({
        message: "Get transaction failed",
        transactionId,
        error: error.message,
      });
      if (error instanceof HttpException) throw error;
      throw new HttpException(
        error.message || "Failed to get transaction",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // ==========================================================================
  // BALANCE QUERIES
  // ==========================================================================

  @Get("inventory/:inventoryId/balance")
  @ApiOperation({ summary: "Get inventory balance at a point in time" })
  @ApiParam({ name: "inventoryId", description: "Inventory item ID" })
  @ApiResponse({
    status: 200,
    description: "Returns the balance",
    type: InventoryBalanceResponseDto,
  })
  async getBalanceAt(
    @Param("inventoryId") inventoryId: string,
    @Query() query: GetBalanceAtQueryDto,
    @CurrentUser() user: { userId: string; restaurantId: string },
  ): Promise<InventoryBalanceResponseDto> {
    try {
      return await this.ledgerService.getBalanceAt(
        user.restaurantId,
        inventoryId,
        query.asOf,
        query.stockType,
      );
    } catch (error) {
      this.logger.error({
        message: "Get balance failed",
        inventoryId,
        error: error.message,
      });
      if (error instanceof HttpException) throw error;
      throw new HttpException(
        error.message || "Failed to get balance",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get("inventory/:inventoryId/history")
  @ApiOperation({ summary: "Get transaction history for an inventory item" })
  @ApiParam({ name: "inventoryId", description: "Inventory item ID" })
  @ApiQuery({
    name: "days",
    required: false,
    description: "Number of days to look back (default: 30)",
  })
  @ApiResponse({
    status: 200,
    description: "Returns transaction history",
    type: [InventoryTransactionResponseDto],
  })
  async getTransactionHistory(
    @Param("inventoryId") inventoryId: string,
    @Query("days") days: number = 30,
    @CurrentUser() user: { userId: string; restaurantId: string; role?: string | null },
  ): Promise<InventoryTransactionResponseDto[]> {
    try {
      const rows = await this.ledgerService.getTransactionHistory(
        user.restaurantId,
        inventoryId,
        days,
      );
      return rows.map((t) => withoutCost(t, user));
    } catch (error) {
      this.logger.error({
        message: "Get history failed",
        inventoryId,
        error: error.message,
      });
      if (error instanceof HttpException) throw error;
      throw new HttpException(
        error.message || "Failed to get transaction history",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // ==========================================================================
  // SUMMARY & ANALYTICS
  // ==========================================================================

  @Get("summary")
  @ApiOperation({ summary: "Get transaction summary for a date range" })
  @ApiQuery({ name: "startDate", description: "Start date (ISO)" })
  @ApiQuery({ name: "endDate", description: "End date (ISO)" })
  @ApiResponse({
    status: 200,
    description: "Returns transaction summary",
    type: TransactionSummaryResponseDto,
  })
  async getTransactionSummary(
    @Query("startDate") startDate: string,
    @Query("endDate") endDate: string,
    @CurrentUser() user: { userId: string; restaurantId: string },
  ): Promise<TransactionSummaryResponseDto> {
    try {
      return await this.ledgerService.getTransactionSummary(
        user.restaurantId,
        startDate,
        endDate,
      );
    } catch (error) {
      // A refusal the service spoke (a missing or unreadable date: 400; a
      // window it could not read whole: 503) keeps its own status and words.
      if (error instanceof HttpException) throw error;
      this.logger.error({
        message: "Get summary failed",
        error: error.message,
      });
      throw new HttpException(
        error.message || "Failed to get transaction summary",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // ==========================================================================
  // RECONCILIATION
  // ==========================================================================

  @Post("inventory/:inventoryId/reconcile")
  @ApiOperation({
    summary: "Reconcile inventory with physical count",
    description:
      "ADR 0078: the count is recorded whether or not it changed anything. A count that MATCHES stock returns 200 with `transaction: null` — it used to return 400 (\"No adjustment needed - counts match\"), so a manager who counted a shelf and found it correct got an error and the correct outcome left no record anywhere.",
  })
  @ApiParam({ name: "inventoryId", description: "Inventory item ID" })
  @ApiResponse({
    status: 201,
    description:
      "The count, always. `transaction` is null when the books were already right.",
    type: ReconcileResultDto,
  })
  async reconcileInventory(
    @Param("inventoryId") inventoryId: string,
    @Body()
    body: {
      /** Only logged. A good with no library title (flour, napkins) sends none. */
      wineId?: string;
      actualCount: number;
      notes?: string;
      clientCountId?: string;
    },
    @CurrentUser() user: { userId: string; restaurantId: string; role?: string | null },
  ): Promise<ReconcileResultDto> {
    try {
      const result = await this.ledgerService.reconcileInventory(
        user.restaurantId,
        user.userId,
        inventoryId,
        body.wineId,
        body.actualCount,
        body.notes,
        body.clientCountId,
      );
      return { ...result, transaction: withoutCost(result.transaction, user) };
    } catch (error) {
      this.logger.error({
        message: "Reconciliation failed",
        inventoryId,
        error: error.message,
      });

      // The "No adjustment needed" re-throw that used to live here is gone with
      // the exception that produced it (ADR 0078). Agreement is a 200.
      if (error instanceof HttpException) throw error;

      throw new HttpException(
        error.message || "Failed to reconcile inventory",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

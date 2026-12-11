import { Body, Controller, Get, HttpException, HttpStatus, Param, Put, UseGuards } from "@nestjs/common";
import { ApiOperation } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { assertHoldsHouseMoney } from "./document-money-gate";
import { LinePartRequest } from "./line-parts";
import { LinePartsService } from "./line-parts.service";

type AuthedUser = { userId: string; restaurantId: string; role?: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUuid(value: unknown, label: string): void {
  if (typeof value === "string" && UUID_RE.test(value)) return;
  throw new HttpException(`The ${label} in this request is not an id we can read.`, HttpStatus.BAD_REQUEST);
}

/** At most this many parts: a case of 24 split bottle by bottle. */
const MAX_PARTS = 24;

/**
 * A mixed-case paper line split into its goods (r111 invoices-r111-g5). The
 * same path as `DocumentsController`, kept apart so the split has one small
 * home. Desk work: the split writes money onto order lines, so it is the
 * owner's and manager's act (`document-money-gate.ts`), refused before any read.
 */
@UseGuards(JwtAuthGuard)
@Controller("procurement/documents")
export class LinePartsController {
  constructor(private readonly parts: LinePartsService) {}

  @Put(":id/lines/:lineId/parts")
  @ApiOperation({
    summary: "Split a mixed-case line into the goods it holds",
    description:
      "Each part is a good (inventoryId) or an order line (orderLineId), or both, plus a whole number of bottles; the parts hold exactly the line's bottles. " +
      "The line's total is shared by bottles to the cent by largest remainder, unless every part carries the paper's printedAmount, which must add up to the total. " +
      "An empty parts list clears the split. Another house's good or order line is 404, the same as an id that does not exist. A checked paper is 409.",
  })
  async setParts(
    @Param("id") documentId: string,
    @Param("lineId") lineId: string,
    @Body() body: { parts?: LinePartRequest[] },
    @CurrentUser() user: AuthedUser,
  ) {
    requireUuid(documentId, "document id");
    requireUuid(lineId, "line id");
    assertHoldsHouseMoney(user, "line_split");
    const raw = body?.parts;
    if (!Array.isArray(raw))
      throw new HttpException("Send the parts as a list; an empty list clears the split.", HttpStatus.BAD_REQUEST);
    if (raw.length > MAX_PARTS)
      throw new HttpException(`A line splits into at most ${MAX_PARTS} goods.`, HttpStatus.BAD_REQUEST);
    const parts: LinePartRequest[] = raw.map((p, i) => {
      if (!p || typeof p !== "object")
        throw new HttpException(`Part ${i + 1} is not a part.`, HttpStatus.BAD_REQUEST);
      if (p.inventoryId != null) requireUuid(p.inventoryId, `good of part ${i + 1}`);
      if (p.orderLineId != null) requireUuid(p.orderLineId, `order line of part ${i + 1}`);
      return {
        inventoryId: p.inventoryId ?? null,
        orderLineId: p.orderLineId ?? null,
        qtyBottles: Number(p.qtyBottles),
        printedAmount: p.printedAmount ?? null,
      };
    });
    return this.parts.setParts({
      restaurantId: user.restaurantId,
      documentId,
      lineId,
      userId: user.userId ?? null,
      parts,
    });
  }

  @Get(":id/parts")
  @ApiOperation({
    summary: "The goods each split line of this paper holds",
    description:
      "By line, then part, with each part's share of the line's allowance and deposit. Owners and managers only: the parts carry money.",
  })
  async listParts(@Param("id") documentId: string, @CurrentUser() user: AuthedUser) {
    requireUuid(documentId, "document id");
    assertHoldsHouseMoney(user, "line_split");
    return { parts: await this.parts.partsFor(user.restaurantId, documentId) };
  }

  @Get(":id/split-choices")
  @ApiOperation({
    summary: "The order lines a split of this paper may name",
    description:
      "Every line of every order linked to this paper, in this house, with its good and ordered bottles. Owners and managers only, the same gate as the split.",
  })
  async splitChoices(@Param("id") documentId: string, @CurrentUser() user: AuthedUser) {
    requireUuid(documentId, "document id");
    assertHoldsHouseMoney(user, "line_split");
    return { orderLines: await this.parts.splitChoices(user.restaurantId, documentId) };
  }
}

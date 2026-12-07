import { ApiProperty } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from "class-validator";
import { TILL_DRAFT_MAX_LINES } from "../till-price-draft";

/**
 * The body of `POST /menu-versions/:restaurantId/till-prices/draft` (r113
 * menu-g2): the current menu and the lines the house ticked. No price: the
 * server reads the till's prices again and never takes one from the client.
 */
export class TillPriceDraftDto {
  @ApiProperty({ description: "The current menu the page read the till against; any other is 409." })
  @IsUUID()
  menuId: string;

  @ApiProperty({ description: `The ticked lines of the current menu, 1 to ${TILL_DRAFT_MAX_LINES}.`, type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TILL_DRAFT_MAX_LINES)
  @IsUUID("all", { each: true })
  lineIds: string[];
}

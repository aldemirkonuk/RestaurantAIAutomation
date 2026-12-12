import { Body, Controller, HttpException, HttpStatus, Param, Post, UseGuards } from "@nestjs/common";
import { ApiOperation } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { assertHoldsHouseMoney } from "./document-money-gate";
import { PaperSplitService } from "./paper-split.service";

type AuthedUser = { userId: string; restaurantId: string; role?: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Split a bundled PDF into its papers (r113 invoices-r113-8, DD-r112-47). The
 * same path as `DocumentsController`, kept apart so the split has one small
 * home. It replaces a paper on the record the house pays from, so it is the
 * owner's and manager's act, refused before any read.
 */
@UseGuards(JwtAuthGuard)
@Controller("procurement/documents")
export class PaperSplitController {
  constructor(private readonly splitter: PaperSplitService) {}

  @Post(":id/split")
  @ApiOperation({
    summary: "Split a PDF of several papers into one paper per page range",
    description:
      "Body: {ranges:[{from, to}]}, pages counted from 1, every page in exactly one range, at least two ranges. Each range becomes its own PDF (fixed metadata, so the same pages give the same sha256) and goes through the normal intake; each new paper carries split_from_document_id. The bundle is marked superseded only when every range was filed, and its file is kept. Another house's paper is 404, a verified, paid, superseded or rejected one is 409, an image or a non-PDF is 422. Owners and managers only.",
  })
  async split(@Param("id") documentId: string, @Body() body: { ranges?: unknown }, @CurrentUser() user: AuthedUser) {
    assertHoldsHouseMoney(user, "paper_split");
    if (!UUID_RE.test(documentId ?? ""))
      throw new HttpException("The document id in this request is not an id we can read.", HttpStatus.BAD_REQUEST);
    const result = await this.splitter.split(user.restaurantId, documentId, body?.ranges);
    if (!result.ok)
      throw new HttpException(
        { message: result.refused, ...(result.parts ? { parts: result.parts } : {}) },
        result.status === 502 ? HttpStatus.BAD_GATEWAY : result.status,
      );
    return result;
  }
}

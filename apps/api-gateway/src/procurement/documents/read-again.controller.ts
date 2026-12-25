import { Controller, HttpException, HttpStatus, Param, Post, UseGuards } from "@nestjs/common";
import { ApiOperation } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { doorEchoOf, holdsHouseMoney } from "./document-money-gate";
import { DocumentIntakeService } from "./document-intake.service";

type AuthedUser = { userId: string; restaurantId: string; role?: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read a paper that was stored unread, from the file kept for it. As open as
 * the upload it finishes: it writes the same lines the upload would have, no
 * stock, cost or order, and it shows amounts only to whoever holds the money.
 */
@UseGuards(JwtAuthGuard)
@Controller("procurement/documents")
export class ReadAgainController {
  constructor(private readonly intake: DocumentIntakeService) {}

  @Post(":id/read-again")
  @ApiOperation({
    summary: "Read a paper that was stored unread, from its own kept file",
    description:
      "No body. For a paper filed while the reader was off or did not answer. Answers {documentId, duplicate, document} as the upload does; a session that does not hold the house's money gets the cut-down document and `amountsWithheld: true`. 404 another house's paper, 409 one that was already read (never read over), 422 one with no kept file or that still cannot be read, 503 with the sentence to show while the reader is still off. Writes no stock, cost or orders.",
  })
  async readAgain(@Param("id") documentId: string, @CurrentUser() user: AuthedUser) {
    if (!UUID_RE.test(documentId ?? ""))
      throw new HttpException("The document id in this request is not an id we can read.", HttpStatus.BAD_REQUEST);
    const read = await this.intake.readStoredPaper(user.restaurantId, documentId);
    const holder = holdsHouseMoney(user.role ?? null);
    if (!read.ok) {
      // The reader's own notes on a paper it could not read may quote its figures.
      const said =
        read.status === 422 && read.quotesPaper && !holder
          ? "This paper still could not be read. Take a new photo of it and send that."
          : read.refused;
      throw new HttpException(said, read.status);
    }
    const { result } = read;
    return {
      documentId: result.documentId,
      duplicate: result.duplicate,
      document: holder ? result.parsed : doorEchoOf(result.parsed),
      ...(holder ? {} : { amountsWithheld: true }),
      ...(result.vendor ? { vendor: result.vendor } : {}),
      ...(result.duplicateOf ? { duplicateOf: result.duplicateOf } : {}),
      ...(result.vendorStampError ? { vendorStampError: result.vendorStampError } : {}),
    };
  }
}

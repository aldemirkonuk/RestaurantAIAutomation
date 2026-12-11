import { Body, Controller, Get, Header, HttpException, HttpStatus, Put, Query, Res, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { DatabaseService } from "../../database/database.service";
import { readSnapshot } from "../canonical/from-document-rows";
import { holdsHouseMoney } from "./document-money-gate";
import { BILL_CLASSES, BILL_FORMATS, type AccountCode, type BillClass, type BillFormat } from "./bills-export";
import { readAccountCodes, readBills } from "./bills-read";

/**
 * r114 invoices-g1: verified papers go to the books as bills (Xero or
 * QuickBooks CSV) that tie to each paper to the cent, on the accounts the
 * house named per class. Owner and manager only; staff get a 403 in words
 * before anything is read. The house is always the token's.
 */
type AuthedUser = { userId: string; restaurantId: string; role?: string | null };

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const BOOKS_ONLY =
  "Bills for the books carry the house's money, so they are for the people who keep the books here; ask a manager or an owner for them.";

function mustHoldMoney(user: AuthedUser): void {
  if (!holdsHouseMoney(user.role ?? null)) throw new HttpException(BOOKS_ONLY, HttpStatus.FORBIDDEN);
}

function period(format?: string, from?: string, to?: string): { format: BillFormat; from: string; to: string } {
  if (!BILL_FORMATS.includes(format as BillFormat))
    throw new HttpException("Say which books the bills are for: format=xero or format=qbo.", HttpStatus.BAD_REQUEST);
  if (!from || !to || !DAY.test(from) || !DAY.test(to))
    throw new HttpException("Give the period as from=YYYY-MM-DD and to=YYYY-MM-DD.", HttpStatus.BAD_REQUEST);
  if (from > to)
    throw new HttpException(`The period starts on ${from}, after it ends on ${to}.`, HttpStatus.BAD_REQUEST);
  return { format: format as BillFormat, from, to };
}

@ApiTags("procurement")
@UseGuards(JwtAuthGuard)
@Controller("procurement/documents/export")
export class BillsExportController {
  constructor(private readonly db: DatabaseService) {}

  /** The vendor each paper names: this house's vendor row first, else what the paper printed. */
  private async vendorNames(rows: Record<string, unknown>[], restaurantId: string): Promise<Map<string, string | null>> {
    const ids = [...new Set(rows.map((r) => r.provider_id as string | null).filter((x): x is string => !!x))];
    const byId = new Map<string, string | null>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await this.db
        .getClient()
        .from("providers")
        .select("id, name, company_name")
        .in("id", ids.slice(i, i + 200))
        // only this house's vendor rows name a paper
        .eq("restaurant_id", restaurantId);
      if (error) throw new Error(`The vendors could not be read: ${error.message}`);
      for (const p of (data ?? []) as { id: string; name: string | null; company_name: string | null }[])
        byId.set(p.id, p.company_name || p.name || null);
    }
    return new Map(
      rows.map((r) => [
        r.id as string,
        (r.provider_id ? byId.get(r.provider_id as string) : null) ?? readSnapshot(r.extracted).vendorName ?? null,
      ]),
    );
  }

  private async build(user: AuthedUser, format?: string, from?: string, to?: string) {
    mustHoldMoney(user);
    const p = period(format, from, to);
    try {
      return await readBills(this.db.getClient(), user.restaurantId, p.from, p.to, p.format, (rows) =>
        this.vendorNames(rows, user.restaurantId),
      );
    } catch (e) {
      throw new HttpException(`${(e as Error).message}, so no bills were made.`, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Get("bills")
  @ApiOperation({ summary: "Bills for Xero or QuickBooks, with the papers held and why (owner/manager)" })
  @ApiQuery({ name: "format", enum: ["xero", "qbo"] })
  @ApiQuery({ name: "from", description: "YYYY-MM-DD, the paper's date" })
  @ApiQuery({ name: "to", description: "YYYY-MM-DD, inclusive" })
  async bills(
    @CurrentUser() user: AuthedUser,
    @Query("format") format?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const b = await this.build(user, format, from, to);
    return { ...b, filename: `bills-${b.format}-${b.from}-to-${b.to}.csv` };
  }

  @Get("bills.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @ApiOperation({ summary: "The bills file alone; held papers are left out (see GET bills)" })
  async billsCsv(
    @CurrentUser() user: AuthedUser,
    @Res({ passthrough: true }) res: { setHeader: (k: string, v: string) => void },
    @Query("format") format?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ): Promise<string> {
    const b = await this.build(user, format, from, to);
    res.setHeader("Content-Disposition", `attachment; filename="bills-${b.format}-${b.from}-to-${b.to}.csv"`);
    return b.csv;
  }

  @Get("account-codes")
  @ApiOperation({ summary: "The account each bill row class posts to (owner/manager)" })
  async accountCodes(@CurrentUser() user: AuthedUser) {
    mustHoldMoney(user);
    try {
      return { classes: BILL_CLASSES, codes: await readAccountCodes(this.db.getClient(), user.restaurantId) };
    } catch (e) {
      throw new HttpException(`${(e as Error).message}.`, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  /**
   * Set the house's codes. A class sent with an empty code is cleared, so its
   * bills are held again. Every class is checked before anything is written.
   */
  @Put("account-codes")
  @ApiOperation({ summary: "Set the account (and tax type) per bill row class (owner/manager)" })
  async setAccountCodes(
    @CurrentUser() user: AuthedUser,
    @Body() body: { codes?: Array<{ class?: unknown; accountCode?: unknown; taxType?: unknown }> },
  ) {
    mustHoldMoney(user);
    const list = Array.isArray(body?.codes) ? body.codes : null;
    if (!list || list.length === 0 || list.length > BILL_CLASSES.length)
      throw new HttpException("Send the codes as a list, one per class.", HttpStatus.BAD_REQUEST);
    const set: AccountCode[] = [];
    const clear: BillClass[] = [];
    const seen = new Set<string>();
    for (const c of list) {
      const cls = String(c?.class ?? "");
      if (!(BILL_CLASSES as readonly string[]).includes(cls))
        throw new HttpException(`"${cls}" is not a class a bill row carries, so nothing was saved.`, HttpStatus.BAD_REQUEST);
      if (seen.has(cls)) throw new HttpException(`${cls} is sent twice, so nothing was saved.`, HttpStatus.BAD_REQUEST);
      seen.add(cls);
      const code = typeof c.accountCode === "string" ? c.accountCode.trim() : "";
      const tax = typeof c.taxType === "string" ? c.taxType.trim() : "";
      if (code.length > 64 || tax.length > 64)
        throw new HttpException(`${cls}'s code or tax type is longer than 64 characters, so nothing was saved.`, HttpStatus.BAD_REQUEST);
      if (!code) clear.push(cls as BillClass);
      else set.push({ class: cls as BillClass, account_code: code, tax_type: tax || null });
    }
    const client = this.db.getClient();
    if (set.length) {
      const { error } = await client.from("house_account_codes").upsert(
        set.map((s) => ({
          restaurant_id: user.restaurantId,
          ...s,
          updated_by: user.userId,
          updated_at: new Date().toISOString(),
        })),
        { onConflict: "restaurant_id,class" },
      );
      if (error)
        throw new HttpException(`The codes could not be saved: ${error.message}.`, HttpStatus.INTERNAL_SERVER_ERROR);
    }
    if (clear.length) {
      const { error } = await client
        .from("house_account_codes")
        .delete()
        .eq("restaurant_id", user.restaurantId)
        .in("class", clear);
      if (error)
        throw new HttpException(`The cleared codes could not be removed: ${error.message}.`, HttpStatus.INTERNAL_SERVER_ERROR);
    }
    return { classes: BILL_CLASSES, codes: await readAccountCodes(client, user.restaurantId) };
  }
}

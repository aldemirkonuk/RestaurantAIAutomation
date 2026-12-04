import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { DatabaseService } from "../../database/database.service";
import {
  LinePartRequest,
  planLineParts,
  spreadLineMoney,
  StoredPart,
} from "./line-parts";

/** A part as the review card reads it back. */
export interface LinePartView {
  lineNo: number;
  partNo: number;
  inventoryId: string | null;
  orderLineId: string | null;
  qtyBottles: number;
  amount: string | null;
  amountSource: "printed" | "shared" | null;
  allowance: string | null;
  deposit: string | null;
}

interface LineRow {
  id: string;
  line_no: number;
  qty_bottles: number | string | null;
  line_total: number | string | null;
  allowance: number | string | null;
  deposit: number | string | null;
  uom: string | null;
}

const LINE_COLUMNS = "id, line_no, qty_bottles, line_total, allowance, deposit, uom";

/**
 * Split a mixed-case paper line into its goods, or read the splits back
 * (r111 invoices-r111-g5). The maths is `line-parts.ts`; the house is the
 * database's answer: every key on `procurement_line_parts` is composite with
 * `restaurant_id`, so another house's good or order line fails its key and is
 * told 404, the same answer as an id that does not exist.
 */
@Injectable()
export class LinePartsService {
  constructor(private readonly db: DatabaseService) {}

  async setParts(args: {
    restaurantId: string;
    documentId: string;
    lineId: string;
    userId: string | null;
    parts: LinePartRequest[];
  }): Promise<{ lineNo: number; parts: LinePartView[] }> {
    const client = this.db.getClient();
    const read = await client
      .from("procurement_document_lines")
      .select(LINE_COLUMNS)
      .eq("id", args.lineId)
      .eq("document_id", args.documentId)
      .eq("restaurant_id", args.restaurantId)
      .maybeSingle();
    // A failed read is never a missing line (ADR 0067).
    if (read.error)
      throw new HttpException(
        `The line could not be read (${read.error.message}), so nothing was split. Retry is safe.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    const line = read.data as LineRow | null;
    if (!line) throw new HttpException("Document or line not found", HttpStatus.NOT_FOUND);

    let planned: ReturnType<typeof planLineParts> = { ok: true, parts: [] };
    if (args.parts.length) {
      planned = planLineParts(
        {
          qtyBottles: line.qty_bottles,
          lineTotal: line.line_total,
          allowance: line.allowance,
          deposit: line.deposit,
          uom: line.uom,
        },
        args.parts,
      );
      if (!planned.ok) throw new HttpException(planned.reason, HttpStatus.BAD_REQUEST);

      // An order line another line of this paper already meets cannot be met
      // twice: the bottles would be invoiced against it twice.
      const named = planned.parts.map((p) => p.orderLineId).filter((x): x is string => !!x);
      if (named.length) {
        const others = await client
          .from("procurement_document_lines")
          .select("line_no, order_line_id")
          .eq("document_id", args.documentId)
          .eq("restaurant_id", args.restaurantId)
          .in("order_line_id", named)
          .neq("id", line.id);
        if (others.error)
          throw new HttpException(
            `The paper's other lines could not be read (${others.error.message}), so nothing was split. Retry is safe.`,
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        const clash = (others.data ?? [])[0] as { line_no: number } | undefined;
        if (clash)
          throw new HttpException(
            `Line ${clash.line_no} of this paper already meets that order line, so a part of line ${line.line_no} cannot meet it too.`,
            HttpStatus.CONFLICT,
          );
      }
    }
    const parts = planned.ok ? planned.parts : [];

    const rpc = await client.rpc("set_procurement_line_parts", {
      p_restaurant_id: args.restaurantId,
      p_document_id: args.documentId,
      p_line_no: line.line_no,
      p_parts: parts.map((p) => ({
        part_no: p.partNo,
        inventory_id: p.inventoryId,
        order_line_id: p.orderLineId,
        qty_bottles: p.qtyBottles,
        amount: p.amount,
        amount_source: p.amountSource,
      })),
      p_user_id: args.userId,
    });
    if (rpc.error) throw refusalFor(rpc.error);

    const shares = spreadLineMoney(
      { qtyBottles: line.qty_bottles, lineTotal: line.line_total, allowance: line.allowance, deposit: line.deposit },
      parts as StoredPart[],
    );
    return {
      lineNo: line.line_no,
      parts: parts.map((p, i) => ({
        lineNo: line.line_no,
        ...p,
        allowance: shares[i].allowance,
        deposit: shares[i].deposit,
      })),
    };
  }

  /** A paper's parts, page by page until a short page. */
  private async allParts(
    restaurantId: string,
    documentId: string,
  ): Promise<{ data: any[] | null; error: { message: string } | null }> {
    const rows: any[] = [];
    for (let from = 0; ; from += PARTS_PAGE) {
      const page = await this.db
        .getClient()
        .from("procurement_line_parts")
        .select("line_no, part_no, inventory_id, order_line_id, qty_bottles, amount, amount_source")
        .eq("restaurant_id", restaurantId)
        .eq("document_id", documentId)
        .order("line_no", { ascending: true })
        .order("part_no", { ascending: true })
        .range(from, from + PARTS_PAGE - 1);
      if (page.error) return { data: null, error: page.error };
      rows.push(...((page.data ?? []) as any[]));
      if ((page.data ?? []).length < PARTS_PAGE) return { data: rows, error: null };
    }
  }

  /** Every split on one paper, by line then part. A failed read is a 500, never "no splits". */
  async partsFor(restaurantId: string, documentId: string): Promise<LinePartView[]> {
    const client = this.db.getClient();
    const [parts, lines] = await Promise.all([
      this.allParts(restaurantId, documentId),
      client
        .from("procurement_document_lines")
        .select(LINE_COLUMNS)
        .eq("restaurant_id", restaurantId)
        .eq("document_id", documentId),
    ]);
    const failed = parts.error ?? lines.error;
    if (failed)
      throw new HttpException(
        `This paper's splits could not be read (${failed.message}). That is a failed read, not a paper with no splits.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    const byLine = new Map<number, LineRow>();
    for (const l of (lines.data ?? []) as LineRow[]) byLine.set(l.line_no, l);
    const grouped = new Map<number, any[]>();
    for (const p of (parts.data ?? []) as any[]) {
      const list = grouped.get(p.line_no) ?? [];
      list.push(p);
      grouped.set(p.line_no, list);
    }
    const out: LinePartView[] = [];
    for (const [lineNo, rows] of grouped) {
      const line = byLine.get(lineNo);
      const shares = line
        ? spreadLineMoney(
            { qtyBottles: line.qty_bottles, lineTotal: line.line_total, allowance: line.allowance, deposit: line.deposit },
            rows.map((r) => ({ partNo: r.part_no, inventoryId: null, orderLineId: null, qtyBottles: r.qty_bottles, amount: r.amount })),
          )
        : [];
      rows.forEach((r, i) =>
        out.push({
          lineNo,
          partNo: r.part_no,
          inventoryId: r.inventory_id ?? null,
          orderLineId: r.order_line_id ?? null,
          qtyBottles: Number(r.qty_bottles),
          amount: r.amount == null ? null : Number(r.amount).toFixed(2),
          amountSource: r.amount_source ?? null,
          allowance: shares[i]?.allowance ?? null,
          deposit: shares[i]?.deposit ?? null,
        }),
      );
    }
    return out;
  }

  /**
   * The order lines a split may name: every line of every order linked to this
   * paper, in this house. Orders carry one line each today, so a mixed case
   * meets several orders, not the first one the card reads. A failed read is a
   * 500, never "nothing to pick" (ADR 0067); an order line past 1000 is read on
   * the next page, never dropped.
   */
  async splitChoices(restaurantId: string, documentId: string): Promise<SplitChoice[]> {
    const client = this.db.getClient();
    const links = await client
      .from("procurement_document_links")
      .select("order_id")
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId);
    if (links.error)
      throw new HttpException(
        `This paper's orders could not be read (${links.error.message}). That is a failed read, not a paper with no orders.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    const orderIds = [
      ...new Set(((links.data ?? []) as { order_id: string | null }[]).map((l) => l.order_id).filter((x): x is string => !!x)),
    ];
    const out: SplitChoice[] = [];
    if (!orderIds.length) return out;
    for (let from = 0; ; from += PARTS_PAGE) {
      const page = await client
        .from("procurement_order_items")
        .select("id, inventory_id, wine_name, vintage, total_bottles")
        .eq("restaurant_id", restaurantId)
        .in("order_id", orderIds)
        .order("id", { ascending: true })
        .range(from, from + PARTS_PAGE - 1);
      if (page.error)
        throw new HttpException(
          `This paper's order lines could not be read (${page.error.message}). That is a failed read, not an order with no lines.`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      const rows = (page.data ?? []) as any[];
      for (const r of rows)
        out.push({
          orderLineId: r.id,
          inventoryId: r.inventory_id ?? null,
          name: r.wine_name ?? null,
          vintage: r.vintage ?? null,
          bottles: r.total_bottles == null ? null : Number(r.total_bottles),
        });
      if (rows.length < PARTS_PAGE) return out;
    }
  }
}

/** An order line a part of a split may meet, as the review card names it. */
export interface SplitChoice {
  orderLineId: string;
  inventoryId: string | null;
  name: string | null;
  vintage: number | null;
  bottles: number | null;
}

/** Rows per page: PostgREST's max_rows cap, so a long paper is read whole, never cut at 1000. */
export const PARTS_PAGE = 1000;

/** The database's refusal, in the words the review card shows. */
export function refusalFor(error: { code?: string; message?: string }): HttpException {
  const msg = error.message ?? "";
  if (error.code === "23503" && msg.includes("order_line_house_fkey"))
    return new HttpException(
      "This restaurant has no order line with that id, so the line was not split.",
      HttpStatus.NOT_FOUND,
    );
  if (error.code === "23503" && msg.includes("inventory_house_fkey"))
    return new HttpException(
      "That good does not belong to this restaurant, so the line was not split.",
      HttpStatus.NOT_FOUND,
    );
  if (error.code === "P0002") return new HttpException("Document or line not found", HttpStatus.NOT_FOUND);
  if (error.code === "23505")
    return new HttpException("Each part meets its own order line; two parts of this paper name the same one.", HttpStatus.CONFLICT);
  if (error.code === "55000")
    return new HttpException(
      "This paper is already checked, so its lines are not split now. A split belongs to the review, before the paper is checked.",
      HttpStatus.CONFLICT,
    );
  if (error.code === "23514") return new HttpException(`${msg}. Nothing was split.`, HttpStatus.BAD_REQUEST);
  return new HttpException(
    `The split could not be saved (${msg}). Nothing was split; retry is safe.`,
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

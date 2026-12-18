/**
 * BILLS FOR THE BOOKS, the read (r114 invoices-g1). The maths is
 * `bills-export.ts`; this reads the house's verified invoices and credit
 * memos of a period (keyset past 1000), their lines with each line's class,
 * and the house's account codes, every hop with this house's id.
 */
import { billsFile, BILL_CLASSES, type AccountCode, type BillFormat, type BillPaper, type BillsFile } from "./bills-export";
import { PURCHASE_DOC_TYPES, readClassedLines, type PaperIn } from "./purchases-by-category";

type Client = { from: (t: string) => any };
export const BILL_PAGE = 1000;

/** The verified invoices and credit memos dated in [from, to], every page. */
export async function readBillPapers(
  db: Client,
  restaurantId: string,
  from: string,
  to: string,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let after: { at: string; id: string } | null = null;
  for (;;) {
    let q = db
      .from("procurement_documents")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .eq("status", "verified")
      .in("doc_type", [...PURCHASE_DOC_TYPES])
      .gte("doc_date", from)
      .lte("doc_date", to)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    // Keyset, not offset: a paper verified mid-read never shifts a page.
    if (after)
      q = q.or(`created_at.gt."${after.at}",and(created_at.eq."${after.at}",id.gt."${after.id}")`);
    const { data, error } = await q.limit(BILL_PAGE);
    if (error) throw new Error(`The verified papers could not be read: ${error.message}`);
    const page = (data ?? []) as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < BILL_PAGE) return rows;
    const last = page[page.length - 1];
    after = { at: String(last.created_at), id: String(last.id) };
  }
}

export async function readAccountCodes(db: Client, restaurantId: string): Promise<AccountCode[]> {
  const { data, error } = await db
    .from("house_account_codes")
    .select("class, account_code, tax_type")
    .eq("restaurant_id", restaurantId)
    .order("class", { ascending: true });
  if (error) throw new Error(`The house's account codes could not be read: ${error.message}`);
  return ((data ?? []) as AccountCode[]).filter((c) =>
    (BILL_CLASSES as readonly string[]).includes(c.class),
  );
}

const snap = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Read and build the file. `vendorOf` names each paper's vendor (house rows first). */
export async function readBills(
  db: Client,
  restaurantId: string,
  from: string,
  to: string,
  format: BillFormat,
  vendorOf: (rows: Record<string, unknown>[]) => Promise<Map<string, string | null>>,
): Promise<BillsFile & { from: string; to: string }> {
  const rows = await readBillPapers(db, restaurantId, from, to);
  const [codes, linesByPaper, names] = await Promise.all([
    readAccountCodes(db, restaurantId),
    readClassedLines(db, restaurantId, rows.map((r) => r.id as string)),
    vendorOf(rows),
  ]);
  const papers: BillPaper[] = rows.map((r) => ({
    ...(r as unknown as PaperIn),
    doc_number: (r.doc_number as string | null) ?? null,
    doc_date: (r.doc_date as string | null) ?? null,
    vendor: names.get(r.id as string) ?? null,
    tax_breakdown: snap(r.extracted).taxBreakdown,
    einvoice: snap(r.extracted).einvoice,
  }));
  return { ...billsFile(papers, linesByPaper, codes, format), from, to };
}


/**
 * Where the reader was unsure of a line, and what it could not read at all.
 *
 * The line rows carry neither: `procurement_document_lines.qty` is a NOT NULL
 * column, so a quantity nobody could read is stored as 0. Both facts are in the
 * paper's own reading (`procurement_documents.extracted`), which the gateway
 * sends with the paper. Staff get the unread quantities but not the checks,
 * whose sentences may hold amounts.
 *
 * `extracted` is what the reader said, so a mark goes once the stored figure
 * differs from the reader's. Only one correction reaches it: a quantity typed
 * over an unread one takes the `unreadQty` mark off, or a typed 0 would go on
 * reading as "not read".
 */

import type { DocumentReading, ProcurementDocument, ProcurementDocumentLine } from '../../../services/api/documents';

/** The reader's field name for each column a person can correct. */
const COLUMN: Record<string, 'qty' | 'pack_size' | 'unit_price' | 'line_total'> = {
  qty: 'qty',
  packSize: 'pack_size',
  unitPrice: 'unit_price',
  lineTotal: 'line_total',
};

/**
 * The reading once a person has typed a line's quantity, as the gateway keeps
 * it (`withQtyAnswered`): no longer unread, so a typed 0 is a count of none.
 */
export function withQtyAnswered(reading: DocumentReading | null | undefined, lineNo: number): typeof reading {
  if (!reading?.lines?.some((l) => l.lineNo === lineNo && l.unreadQty)) return reading;
  return {
    ...reading,
    lines: reading.lines.map((l) => (l.lineNo === lineNo ? { ...l, unreadQty: undefined } : l)),
    fieldChecks: reading.fieldChecks?.filter((c) => !(c.lineNo === lineNo && c.field === 'qty')),
  };
}

const num = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));

/** The column rounds, so a hair's difference is not a correction. */
const same = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 0.005);

export interface LineChecks {
  /** The stored 0 is a quantity nobody read, not a count of none. */
  unreadQty: boolean;
  /** The columns to mark. */
  columns: Set<string>;
  /** Why, in the reader's words. */
  whys: string[];
}

export function lineChecks(doc: ProcurementDocument, line: ProcurementDocumentLine): LineChecks {
  const reading = doc.extracted;
  const read = reading?.lines?.find((l) => l.lineNo === line.line_no);
  const unreadQty = read?.unreadQty === true && Number(line.qty) === 0;
  const columns = new Set<string>();
  const whys: string[] = [];
  for (const c of reading?.fieldChecks ?? []) {
    if (c.lineNo !== line.line_no) continue;
    const column = COLUMN[c.field];
    if (column) {
      if (read && !same(num(read[c.field]), num(line[column]))) continue;
      columns.add(column);
    }
    whys.push(c.why);
  }
  if (unreadQty) columns.add('qty');
  return { unreadQty, columns, whys };
}

/** What the reader was unsure of on the paper as a whole: its date, its money. */
export function paperChecks(doc: ProcurementDocument): string[] {
  return (doc.extracted?.fieldChecks ?? []).filter((c) => c.lineNo === null).map((c) => c.why);
}

/**
 * The letter that asks a vendor for the invoice of a delivery the door has
 * counted and no paper has followed (r111 invoices g2, DD-r110-37).
 *
 * Pure: the delivery's facts in, a subject and a body out. It reads nothing
 * and writes nothing. It carries no money (the house has no paper to read a
 * price from) and invents nothing: a fact the delivery does not carry is left
 * out, never filled with a placeholder.
 */
export interface InvoiceRequestFacts {
  vendorName: string | null;
  orderNumber: string | null;
  countedAt: string | null;
  countedQty: number;
}

function day(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function composeInvoiceRequestLetter(f: InvoiceRequestFacts): {
  subject: string;
  body: string;
  category: "invoice_mismatch";
} {
  const subject = f.orderNumber
    ? `Invoice request — order ${f.orderNumber}`
    : "Invoice request";
  const received = day(f.countedAt);
  const facts: string[] = [];
  if (f.orderNumber) facts.push(`Order: ${f.orderNumber}`);
  if (received) facts.push(`Received on: ${received}`);
  facts.push(`Counted at our door: ${f.countedQty}`);
  const body = [
    f.vendorName ? `Hello ${f.vendorName} team,` : "Hello,",
    "",
    "We received this delivery and have not had its invoice yet.",
    "",
    ...facts.map((x) => `- ${x}`),
    "",
    "Please send the invoice for it.",
    "",
    "Thank you.",
  ].join("\n");
  return { subject, body, category: "invoice_mismatch" };
}

import { describe, expect, it } from 'vitest';
import type { ProcurementDocument, ProcurementDocumentLine } from '../../../services/api/documents';
import { lineChecks, paperChecks } from './readerChecks';

const paper = (extracted?: unknown) => ({ id: 'd1', extracted }) as unknown as ProcurementDocument;
const row = (over = {}) =>
  ({ id: 'l1', line_no: 1, qty: 0, pack_size: 1, unit_price: 10, line_total: 20, ...over }) as ProcurementDocumentLine;
const reading = {
  lines: [{ lineNo: 1, qty: 0, packSize: 1, unitPrice: 10.0004, lineTotal: 20, unreadQty: true }],
  fieldChecks: [
    { lineNo: 1, field: 'qty', why: 'SYN qty' },
    { lineNo: 1, field: 'unitPrice', why: 'SYN price' },
    { lineNo: 1, field: 'vintage', why: 'SYN year' },
    { lineNo: 2, field: 'qty', why: 'SYN other line' },
    { lineNo: null, field: 'docDate', why: 'SYN date' },
  ],
};

describe('lineChecks', () => {
  it('marks this line only, and a stored 0 nobody read as unread', () => {
    const c = lineChecks(paper(reading), row());
    expect(c.unreadQty).toBe(true);
    expect([...c.columns].sort()).toEqual(['qty', 'unit_price']);
    expect(c.whys).toEqual(['SYN qty', 'SYN price', 'SYN year']);
  });
  it('drops a mark once a person corrected that figure, and keeps the others', () => {
    const c = lineChecks(paper(reading), row({ qty: 6 }));
    expect(c.unreadQty).toBe(false);
    expect([...c.columns]).toEqual(['unit_price']);
    expect(c.whys).toEqual(['SYN price', 'SYN year']);
  });
  it('a 0 the paper really states is a 0', () => {
    expect(lineChecks(paper({ lines: [{ lineNo: 1, qty: 0 }] }), row()).unreadQty).toBe(false);
  });
  it('an amounts-withheld or older answer marks nothing it was not told', () => {
    for (const e of [undefined, null, {}]) expect(lineChecks(paper(e), row()).whys).toEqual([]);
    expect(lineChecks(paper({ lines: [{ lineNo: 1, unreadQty: true }] }), row()).unreadQty).toBe(true);
  });
  it('the paper’s own doubts are apart from the lines’', () => {
    expect(paperChecks(paper(reading))).toEqual(['SYN date']);
  });
});

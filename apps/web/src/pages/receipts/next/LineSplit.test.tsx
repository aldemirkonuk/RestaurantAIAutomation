import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ setLineParts: vi.fn() }));
vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return { ...mod, documentsApi: { ...mod.documentsApi, setLineParts: api.setLineParts } };
});

import { LineSplitRow, PART_ROW_PX, canSaveSplit, placedBottles, splittable } from './LineSplit';
import type { LinePart, ProcurementDocumentLine, SplitChoice } from '../../../services/api/documents';

const MALBEC = '11111111-1111-4111-8111-111111111111';
const CHARD = '22222222-2222-4222-8222-222222222222';

const line = {
  id: 'l3',
  line_no: 3,
  description: 'Mixed case',
  qty: 1,
  uom: 'case',
  qty_bottles: 12,
  line_total: 180,
} as unknown as ProcurementDocumentLine;

const choices: SplitChoice[] = [
  { orderLineId: MALBEC, inventoryId: 'inv-malbec', name: 'Malbec', vintage: 2022, bottles: 6 },
  { orderLineId: CHARD, inventoryId: 'inv-chard', name: 'Chardonnay', vintage: null, bottles: 6 },
];

const saved: LinePart[] = [
  { lineNo: 3, partNo: 1, inventoryId: 'inv-malbec', orderLineId: MALBEC, qtyBottles: 6, amount: '90.00', amountSource: 'shared', allowance: null, deposit: null },
  { lineNo: 3, partNo: 2, inventoryId: 'inv-chard', orderLineId: CHARD, qtyBottles: 6, amount: '90.00', amountSource: 'shared', allowance: null, deposit: null },
];

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <table>
        <tbody>{children}</tbody>
      </table>
    </QueryClientProvider>
  );
}

const onSaved = vi.fn();
const onClose = vi.fn();

function editor(over: Partial<Parameters<typeof LineSplitRow>[0]> = {}) {
  return render(
    <LineSplitRow
      docId="d1"
      line={line}
      currency="USD"
      parts={[]}
      editing
      canEdit
      choices={choices}
      choicesError={null}
      onClose={onClose}
      onSaved={onSaved}
      {...over}
    />,
    { wrapper },
  );
}

function fill(i: number, orderLineId: string, qty: string) {
  fireEvent.change(screen.getByLabelText(`Good of part ${i}`), { target: { value: orderLineId } });
  fireEvent.change(screen.getByLabelText(`Bottles of part ${i}`), { target: { value: qty } });
}

beforeEach(() => {
  api.setLineParts.mockReset();
  api.setLineParts.mockResolvedValue({ lineNo: 3, parts: saved });
  onSaved.mockClear();
  onClose.mockClear();
});

describe('which lines may be split', () => {
  it('a whole count of at least two bottles, not in kegs or litres', () => {
    expect(splittable({ qty_bottles: 12, uom: 'case' })).toBe(true);
    expect(splittable({ qty_bottles: 2, uom: 'bottle' })).toBe(true);
    expect(splittable({ qty_bottles: 1, uom: 'bottle' })).toBe(false);
    expect(splittable({ qty_bottles: 12.5, uom: 'case' })).toBe(false);
    expect(splittable({ qty_bottles: -12, uom: 'case' })).toBe(false);
    expect(splittable({ qty_bottles: 4, uom: 'keg' })).toBe(false);
    expect(splittable({ qty_bottles: 20, uom: 'Liter' })).toBe(false);
  });
});

describe('the sum gate', () => {
  it('counts only whole bottles of at least one, and saves only at exactly the line', () => {
    expect(placedBottles([{ qty: '6' }, { qty: '5' }])).toBe(11);
    expect(placedBottles([{ qty: '6' }, { qty: '1.5' }, { qty: '-2' }, { qty: '' }])).toBe(6);
    expect(canSaveSplit([{ orderLineId: MALBEC, qty: '6' }, { orderLineId: CHARD, qty: '6' }], 12)).toBe(true);
    expect(canSaveSplit([{ orderLineId: MALBEC, qty: '6' }, { orderLineId: CHARD, qty: '5' }], 12)).toBe(false);
    expect(canSaveSplit([{ orderLineId: MALBEC, qty: '6' }, { orderLineId: CHARD, qty: '7' }], 12)).toBe(false);
    expect(canSaveSplit([{ orderLineId: MALBEC, qty: '6' }, { orderLineId: '', qty: '6' }], 12)).toBe(false);
    expect(canSaveSplit([{ orderLineId: MALBEC, qty: '12' }], 12)).toBe(false);
    expect(canSaveSplit([{ orderLineId: MALBEC, qty: '6.5' }, { orderLineId: CHARD, qty: '5.5' }], 12)).toBe(false);
  });

  it('Save stays off until the parts hold the line\'s 12 bottles, and says how many are placed', () => {
    editor();
    const save = screen.getByRole('button', { name: 'Save the split' });
    expect(save).toBeDisabled();
    fill(1, MALBEC, '6');
    fill(2, CHARD, '5');
    expect(screen.getByText('11 of 12 bottles placed')).toHaveAttribute('role', 'status');
    expect(save).toBeDisabled();
    fill(2, CHARD, '6');
    expect(screen.getByText('12 of 12 bottles placed')).toHaveAttribute('role', 'status');
    expect(save).toBeEnabled();
  });
});

describe('the write', () => {
  it('sends each part with its order line, its good, its bottles and the paper\'s price only when typed', async () => {
    editor();
    fill(1, MALBEC, '6');
    fill(2, CHARD, '6');
    fireEvent.change(screen.getByLabelText('Price on the paper for part 1, if it prints one'), { target: { value: ' 95.00 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the split' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.setLineParts).toHaveBeenCalledWith('d1', 'l3', [
      { orderLineId: MALBEC, inventoryId: 'inv-malbec', qtyBottles: 6, printedAmount: '95.00' },
      { orderLineId: CHARD, inventoryId: 'inv-chard', qtyBottles: 6, printedAmount: null },
    ]);
  });

  it("another house's order line: the gateway's 404 sentence is shown verbatim, and the editor stays", async () => {
    api.setLineParts.mockRejectedValue({
      response: { status: 404, data: { message: 'This restaurant has no order line with that id, so the line was not split.' } },
    });
    editor();
    fill(1, MALBEC, '6');
    fill(2, CHARD, '6');
    fireEvent.click(screen.getByRole('button', { name: 'Save the split' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This restaurant has no order line with that id, so the line was not split.',
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save the split' })).toBeInTheDocument();
  });

  it('Undo split sends an empty list', async () => {
    editor({ editing: false, parts: saved });
    fireEvent.click(screen.getByRole('button', { name: 'Undo the split of line 3' }));
    await waitFor(() => expect(api.setLineParts).toHaveBeenCalledWith('d1', 'l3', []));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('a checked paper shows its parts with no Undo', () => {
    editor({ editing: false, parts: saved, canEdit: false });
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull();
  });
});

describe('what the saved split says', () => {
  it('each part names its good and bottles and its share of the 180.00, 90.00 each', () => {
    editor({ editing: false, parts: saved });
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      '6 bottlesMalbec 2022$90.00 · shared by bottles',
      '6 bottlesChardonnay$90.00 · shared by bottles',
    ]);
  });

  it('two order lines are needed to split into; one or none is said, with no Save', () => {
    editor({ choices: choices.slice(0, 1) });
    expect(screen.getByText(/Only one order line is linked to this paper/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save the split' })).toBeNull();
  });

  it("a failed read of the order lines is said, never an empty picker", () => {
    editor({ choices: undefined, choicesError: { response: { status: 500, data: { message: "This paper's order lines could not be read (down)" } } } });
    expect(screen.getByRole('alert')).toHaveTextContent("This paper's order lines could not be read (down). Nothing can be split until they are.");
  });
});

describe('motion (MOTIONS.md rc-split-part, ADR 0112)', () => {
  function partRows(c: HTMLElement) {
    return Array.from(c.querySelectorAll<HTMLElement>('[data-part-row]'));
  }

  for (const reduce of [false, true]) {
    it(`each part row is a fixed ${PART_ROW_PX} px with no tween, fade or exit${reduce ? ', under reduced motion' : ''}`, () => {
      window.matchMedia = vi.fn().mockImplementation((q: string) => ({
        matches: reduce && q.includes('reduce'),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      })) as unknown as typeof window.matchMedia;
      const { container } = editor();
      expect(partRows(container)).toHaveLength(2);
      fireEvent.click(screen.getByRole('button', { name: 'Add a good' }));
      const rows = partRows(container);
      expect(rows).toHaveLength(3);
      for (const r of rows) {
        expect(r.style.height).toBe('44px');
        expect(r.style.transition).toBe('');
        expect(r.style.animation).toBe('');
        expect(r.style.opacity).toBe('');
      }
      fireEvent.click(screen.getByRole('button', { name: 'Remove part 3' }));
      // Gone at once: no exit animation keeps it in the tree.
      expect(partRows(container)).toHaveLength(2);
    });
  }
});

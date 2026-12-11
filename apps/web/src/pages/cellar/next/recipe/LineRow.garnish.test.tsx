/**
 * r112 drinks-g2: a counted line in each under one piece shows "1 of [N] from one <good>" in the amount's
 * place, stores 1/N, and a staff reader sees the same words. A fresh line ("Cost it") opens the shelf and
 * takes focus on its N; it enters with the cl-rcp-line--in class (none under reduced motion, in the CSS).
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../../../../services/api/client', () => ({ apiClient: { get: vi.fn().mockResolvedValue({ data: { items: [] } }) } }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: '11111111-1111-4111-8111-111111111111' }) }));
vi.mock('./ShelfPicker', () => ({ default: () => <div data-testid="shelf-picker" />, kindWords: () => 'fruit' }));

import LineRow, { LineRowRead, rowQty, type DraftRow } from './LineRow';

const orange: DraftRow = {
  key: 'r1', role: 'stocked', inventoryId: 'i-orange', itemName: 'Orange', itemKind: 'fruit', label: 'Orange twist',
  qtyText: '0.083', storedQty: 1 / 12, pieceText: '12', unit: 'each', saved: null,
};
let last: DraftRow = orange;
function Harness({ start, fresh = false }: { start: DraftRow; fresh?: boolean }) {
  const [row, setRow] = useState(start);
  last = row;
  return (
    <ol>
      <LineRow row={row} say={null} fresh={fresh} onChange={(p) => setRow((r) => ({ ...r, ...p }))} onRemove={() => {}} />
    </ol>
  );
}
const mount = (node: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

describe('a garnish line shares a piece', () => {
  it('shows "1 of 12 from one Orange" in place of the amount, and no amount box', () => {
    mount(<Harness start={orange} />);
    expect(screen.getByTestId('recipe-piece')).toHaveTextContent(/^1 of\s*from one Orange$/);
    expect(screen.getByLabelText('1 of')).toHaveValue('12');
    expect(screen.queryByLabelText('Amount')).toBeNull();
  });

  it('typing N stores 1/N exactly; a bad N is refused and leaves no amount', () => {
    mount(<Harness start={orange} />);
    fireEvent.change(screen.getByLabelText('1 of'), { target: { value: '8' } });
    expect(rowQty(last)).toBe(1 / 8);
    expect(last.saved).toBeNull();
    fireEvent.change(screen.getByLabelText('1 of'), { target: { value: '101' } });
    expect(rowQty(last)).toBeNull();
    expect(screen.getByLabelText('1 of')).toHaveAttribute('aria-invalid', 'true');
    // The form stays while the N is half typed.
    expect(screen.getByTestId('recipe-piece')).toBeInTheDocument();
  });

  it('an ordinary amount in each (1.5, 0.3) keeps the amount box', () => {
    mount(<Harness start={{ ...orange, qtyText: '0.3', storedQty: 0.3, pieceText: undefined }} />);
    expect(screen.queryByTestId('recipe-piece')).toBeNull();
    expect(screen.getByLabelText('Amount')).toHaveValue('0.3');
  });

  it('typing an amount that passes through 1/N keeps the Amount box and its focus (0.25 via 0.2, 0.15 via 0.1, 0.5)', () => {
    mount(<Harness start={{ ...orange, qtyText: '', storedQty: null, pieceText: undefined }} />);
    for (const word of ['0.25', '0.15', '0.5']) {
      const box = screen.getByLabelText('Amount');
      box.focus();
      let typed = '';
      for (const ch of word) {
        typed += ch;
        fireEvent.change(screen.getByLabelText('Amount'), { target: { value: typed } });
        expect(screen.queryByTestId('recipe-piece')).toBeNull();
        expect(screen.getByLabelText('Amount')).toHaveValue(typed);
      }
      expect(rowQty(last)).toBe(Number(word));
    }
  });

  it('an amount of 1/N with no pieceText is an ordinary amount: only pieceText puts a line in share form', () => {
    mount(<Harness start={{ ...orange, pieceText: undefined }} />);
    expect(screen.queryByTestId('recipe-piece')).toBeNull();
    expect(screen.getByLabelText('Amount')).toBeInTheDocument();
  });

  it('a not-counted line in each is never a share', () => {
    mount(<Harness start={{ ...orange, role: 'untracked' }} />);
    expect(screen.queryByTestId('recipe-piece')).toBeNull();
  });

  it('a fresh line opens the shelf, takes focus on its N, and wears the entering class', () => {
    mount(<Harness start={{ ...orange, inventoryId: null, itemName: null, qtyText: '', storedQty: null, pieceText: '' }} fresh />);
    expect(screen.getByTestId('shelf-picker')).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText('1 of'));
    expect(screen.getByTestId('recipe-piece')).toHaveTextContent('from one piece');
    expect(screen.getByTestId('recipe-line')).toHaveClass('cl-rcp-line--in');
  });

  it('a staff reader sees "1 of 12 from one" beside the good', () => {
    mount(
      <ol>
        <LineRowRead row={orange} />
      </ol>,
    );
    expect(screen.getByTestId('recipe-line')).toHaveTextContent('1 of 12 from oneOrange');
  });

  it('the entrance is 180 ms on the house curve and is off under reduced motion', () => {
    const css = readFileSync(join(__dirname, '..', 'cellar-next.css'), 'utf8');
    expect(css).toMatch(/\.cl-rcp-line--in \{ animation: cl-rcp-line-in 180ms cubic-bezier\(0\.16, 1, 0\.3, 1\) both; \}/);
    expect(css).toMatch(/@keyframes cl-rcp-line-in \{ from \{ opacity: 0; transform: translateY\(4px\); \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.cl-rcp-line--in \{ animation: none; \} \}/);
  });
});

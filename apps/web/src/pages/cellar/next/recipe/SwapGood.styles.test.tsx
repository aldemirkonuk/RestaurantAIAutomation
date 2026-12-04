import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ShelfPicker from './ShelfPicker';

// r112 inventory-2: the Swap a good sheet opens from /inventory, which loads
// only inventory-next.css, so its cl-* rules (and the picker row's gap) must
// ride with the component, and the picker row must read right with no CSS.
vi.mock('./useRecipe', () => ({
  useShelf: () => ({
    isLoading: false,
    isError: false,
    data: [{ id: 'i-1', name: 'Local Check Brut NV', kind: 'wine', uom: 'bottle', bottleSizeMl: 750 }],
  }),
}));

describe('Swap a good on a direct /inventory load', () => {
  it('SwapGood imports the stylesheet that holds its cl-* rules', () => {
    const src = readFileSync(resolve(__dirname, 'SwapGood.tsx'), 'utf8');
    expect(src).toMatch(/import\s+'\.\.\/cellar-next\.css';/);
  });

  it('a picker row has a space between the name and the kind', () => {
    render(<ShelfPicker initial="" onPick={() => {}} onClose={() => {}} />);
    const row = screen.getByRole('button', { name: /Local Check Brut NV/ });
    expect(row.textContent).toBe('Local Check Brut NV wine');
  });
});

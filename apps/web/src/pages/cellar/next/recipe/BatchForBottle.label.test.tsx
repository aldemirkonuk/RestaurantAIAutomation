/**
 * r111 drinks-r111-g3: the batch box prints a bottle label. The button needs a plan; the label is out of the
 * app's tree, carries the house's made day, the use-by day when the days are typed, the card's allergen
 * sentence, no money, and nothing is stored.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { RecipeVersion } from '../../../../services/api/recipes';

vi.mock('./useHouseDate', () => ({ useHouseDateForm: () => ({ timeZone: 'Europe/Istanbul', locale: 'tr-TR' }) }));
import BatchForBottle, { BATCH_START, type BatchState } from './BatchForBottle';
import { cardAllergens } from './RecipeCard';

const v = {
  versionId: 'v1', version: 1, yieldServes: 1, method: null, glass: null, garnish: null, createdAt: '2026-11-07T10:00:00Z',
  lines: [{ id: 'l1', position: 0, role: 'stocked', inventoryId: 'i1', label: 'gin', itemName: 'Plymouth gin', itemKind: 'spirit', qtyEntered: 60, unitCode: 'ml', qtyBase: 600, baseUnit: 'ml10', status: 'linked', costPerServe: 3, costBasis: 'lot_wac' }],
} as unknown as RecipeVersion;

function Harness({ open = true, allergens = 'Contains sulphites.' }: { open?: boolean; allergens?: string }) {
  const [s, set] = useState<BatchState>({ ...BATCH_START, open });
  return <BatchForBottle v={v} state={s} setState={set} cost={null} label={{ name: 'Negroni', allergens }} />;
}

const print = vi.fn();
beforeEach(() => {
  print.mockReset();
  window.print = print;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T20:30:00Z')); // 23:30 in an Istanbul house, still the 28th
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  document.documentElement.removeAttribute('data-print-label');
});

describe('Print a label', () => {
  it('is there once a plan is read, and not before', () => {
    render(<Harness open={false} />);
    expect(screen.queryByRole('button', { name: 'Print a label' })).toBeNull();
    cleanup();
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Print a label' })).toBeEnabled();
    cleanup();
    // a bottle that cannot be read is no plan
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Bottle ml'), { target: { value: 'x' } });
    expect(screen.queryByRole('button', { name: 'Print a label' })).toBeNull();
  });

  it('prints the made day in the house zone, a blank use-by line, the pour, the allergens, and no initials unless typed', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Print a label' }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.documentElement.hasAttribute('data-print-label')).toBe(true);
    const label = screen.getByTestId('batch-label');
    expect(label.parentElement).toBe(document.body);
    expect(label).toHaveTextContent('Negroni');
    expect(label).toHaveTextContent('Made 28 Kas 2026');
    expect(label).toHaveTextContent('Use by ______');
    expect(label).toHaveTextContent(/1 l bottle: 16 serves, pour 60 ml\./);
    expect(label).toHaveTextContent('Contains sulphites.');
    expect(label).not.toHaveTextContent('Made by');
    expect(label.textContent).not.toMatch(/[$€£₺]/);
  });

  it('the days give a use-by day, the initials are kept to four, and neither is stored', () => {
    const local = vi.spyOn(window.localStorage, 'setItem');
    const session = vi.spyOn(window.sessionStorage, 'setItem');
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Keeps for (days)'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Made by'), { target: { value: 'abcdef' } });
    fireEvent.click(screen.getByRole('button', { name: 'Print a label' }));
    const label = screen.getByTestId('batch-label');
    expect(label).toHaveTextContent('Use by 1 Ara 2026');
    expect(label).toHaveTextContent('Made by abcd');
    expect(local).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
  });

  it('days that cannot be read are said and nothing prints', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Keeps for (days)'), { target: { value: '91' } });
    expect(screen.getByTestId('recipe-batch-keeps-said')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print a label' })).toBeDisabled();
    expect(print).not.toHaveBeenCalled();
  });

  it('an unread allergen read prints as unread, never free', () => {
    render(<Harness allergens={cardAllergens(null as never)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Print a label' }));
    const label = screen.getByTestId('batch-label');
    expect(label).toHaveTextContent('Allergens could not be read');
    expect(label.textContent).not.toMatch(/free/i);
  });

  it('paper: only the label, on its own 62 x 40 mm page, 44 px on touch, with no animation', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, '../cellar-next.css'), 'utf8').replace(/\s+/g, ' ');
    expect(css).toContain('@page batch-label { size: 62mm 40mm;');
    expect(css).toContain('html[data-print-label] body > *:not(.cl-print-label) { display: none !important; }');
    expect(css).toContain('page: batch-label;');
    expect(css).toContain('.cl-rcp-label-btn { min-height: 44px; }');
    const block = css.slice(css.indexOf('.cl-print-label { display: none; }'), css.indexOf('/* The spec book (r108'));
    expect(block).not.toMatch(/transition|animation|@keyframes/);
  });
});

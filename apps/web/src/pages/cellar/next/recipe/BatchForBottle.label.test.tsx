/**
 * r111 drinks-r111-g3: the batch box prints a bottle label. The button needs a plan; the label is out of the
 * app's tree, carries the house's made day, the use-by day when the days are typed, the card's allergen
 * sentence, no money, and nothing is stored.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { RecipeVersion } from '../../../../services/api/recipes';

const zone = vi.hoisted(() => ({ state: 'read' as 'reading' | 'read' | 'unread' }));
vi.mock('./useHouseDate', () => ({ useHouseDateForm: () => ({ timeZone: zone.state === 'read' ? 'Europe/Istanbul' : undefined, locale: 'tr-TR', zoneState: zone.state }) }));
import BatchForBottle, { BATCH_START, ZONE_UNREAD, type BatchState } from './BatchForBottle';
import { cardAllergens } from './RecipeCard';
import { US_FL_OZ_ML as US_OZ, type Measure } from './measureDialect';

const v = {
  versionId: 'v1', version: 1, yieldServes: 1, method: null, glass: null, garnish: null, createdAt: '2026-11-07T10:00:00Z',
  lines: [{ id: 'l1', position: 0, role: 'stocked', inventoryId: 'i1', label: 'gin', itemName: 'Plymouth gin', itemKind: 'spirit', qtyEntered: 60, unitCode: 'ml', qtyBase: 600, baseUnit: 'ml10', status: 'linked', costPerServe: 3, costBasis: 'lot_wac' }],
} as unknown as RecipeVersion;

function Harness({ open = true, allergens = 'Contains sulphites.', version = v, measure, water = '0' }: { open?: boolean; allergens?: string; version?: RecipeVersion; measure?: Measure; water?: string }) {
  const [s, set] = useState<BatchState>({ ...BATCH_START, open, waterText: water });
  return <BatchForBottle v={version} state={s} setState={set} cost={null} measure={measure} label={{ name: 'Negroni', allergens }} />;
}

// r112 drinks-r112-1: three 22.5 ml lines at 10 % water in a litre. The plan holds 13 pours of 74.25 ml, but in US oz each
// part floors to the eighth (Gin 9¾, ... Water 2⅞ = 32⅛ oz) and 13 x 2½ oz is 32½: the 13th serve would come up short.
const three = {
  ...v,
  lines: ['Gin', 'Campari', 'Vermouth'].map((n, i) => ({
    id: `t${i}`, position: i, role: 'stocked', inventoryId: `ti${i}`, label: n, itemName: n, itemKind: 'spirit', qtyEntered: 22.5, unitCode: 'ml', qtyBase: 225, baseUnit: 'ml10', status: 'linked', costPerServe: null, costBasis: null,
  })),
} as unknown as RecipeVersion;
const FRAC: Record<string, number> = { '': 0, '⅛': 1, '¼': 2, '⅜': 3, '½': 4, '⅝': 5, '¾': 6, '⅞': 7 };
/** Every "N⅝ oz" figure in a sentence, in eighths of a US oz. */
const eighthsIn = (text: string) => Array.from(text.matchAll(/(\d*)([⅛¼⅜½⅝¾⅞]?) oz/g), (m) => Number(m[1] || 0) * 8 + FRAC[m[2]]);

const print = vi.fn();
beforeEach(() => {
  zone.state = 'read';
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

  // r111 walk: while the house zone was pending or after it failed, the label cut the days in the device's zone with no word.
  it('while the house zone is being read the button is disabled, and nothing prints', () => {
    zone.state = 'reading';
    render(<Harness />);
    const btn = screen.getByRole('button', { name: 'Print a label' });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(print).not.toHaveBeenCalled();
  });

  it('when the house zone cannot be read the label leaves the made and use-by days for a pen, and says so beside the button', () => {
    zone.state = 'unread';
    render(<Harness />);
    expect(screen.getByTestId('recipe-batch-zone-said')).toHaveTextContent(ZONE_UNREAD);
    fireEvent.change(screen.getByLabelText('Keeps for (days)'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Print a label' }));
    expect(print).toHaveBeenCalledTimes(1);
    const label = screen.getByTestId('batch-label');
    expect(label).toHaveTextContent('Made ______');
    expect(label).toHaveTextContent('Use by ______');
    expect(label.textContent).not.toMatch(/2026/);
  });

  it('in US oz the label says what the box says, and its serves x its pour never pass the bottle as printed', () => {
    render(<Harness version={three} measure="oz" water="10" />);
    fireEvent.click(screen.getByRole('button', { name: 'Print a label' }));
    const head = screen.getByTestId('batch-label').querySelectorAll('p')[2].textContent ?? '';
    expect(head).toBe('1 l bottle: 12 serves, pour 2½ oz.');
    const box = screen.getByTestId('recipe-batch-said').querySelector('.cl-rcp-batch-head')?.textContent ?? '';
    expect(box.startsWith(head)).toBe(true);
    const serves = Number(/(\d+) serves/.exec(head)?.[1]);
    const [pour] = eighthsIn(head);
    const contents = eighthsIn(box.slice(head.length).replace(/[^.]*spare\./, '')).reduce((a, b) => a + b, 0);
    expect(contents).toBe(257);
    expect(serves * pour).toBeLessThanOrEqual(contents);
  });

  // r113 drinks-r113-1: the ml pour floors like the parts. 63.6 ml in 700 ml once read "11 serves, pour 64 ml": 704 ml
  // against the 699 ml printed beside it.
  const one = (ml: number) => ({ ...v, lines: [{ ...v.lines[0], qtyEntered: ml, qtyBase: Math.round(ml * 10) }] }) as unknown as RecipeVersion;
  const mlIn = (text: string) => Array.from(text.matchAll(/(\d+(?:\.\d+)?) ml/g), (m) => Number(m[1]));
  it('63.6 ml in a 700 ml bottle: the label says 11 serves of a 63 ml pour, inside the 699 ml it prints', () => {
    render(<Harness version={one(63.6)} />);
    fireEvent.change(screen.getByLabelText('Bottle ml'), { target: { value: '700' } });
    fireEvent.click(screen.getByRole('button', { name: 'Print a label' }));
    expect(screen.getByTestId('batch-label').querySelectorAll('p')[2].textContent).toBe('70 cl bottle: 11 serves, pour 63 ml.');
    expect(screen.getByTestId('recipe-batch-said').textContent).toContain('Plymouth gin 699 ml. 1 ml spare.');
  });

  it('over a loop of pours and bottles, in ml and US oz: serves x the printed pour never passes the printed contents', () => {
    for (const measure of ['ml', 'oz'] as const) {
      for (const pour of [63.6, 44.4, 33.3, 22.5, 74.3, 105.7, 0.6]) {
        for (const bottle of ['700', '750', '1000']) {
          render(<Harness version={one(pour)} measure={measure} />);
          fireEvent.change(screen.getByLabelText('Bottle ml'), { target: { value: bottle } });
          fireEvent.click(screen.getByRole('button', { name: 'Print a label' }));
          const head = screen.getByTestId('batch-label').querySelectorAll('p')[2].textContent ?? '';
          const box = screen.getByTestId('recipe-batch-said').querySelector('.cl-rcp-batch-head')?.textContent ?? '';
          const at = `${measure} ${pour} ml in ${bottle}: ${box}`;
          expect(box.startsWith(head), at).toBe(true);
          const serves = Number(/: (\d+) serves?,/.exec(head)?.[1]);
          const rest = box.slice(head.length).replace(/[^.]*spare\./, '');
          // An oz figure under an eighth stays in ml, so each sentence is read in both units.
          const said = (t: string) => mlIn(t).reduce((a, b) => a + b, 0) + eighthsIn(t).reduce((a, b) => a + b, 0) * (US_OZ / 8);
          const printedPour = said(head.slice(head.indexOf('pour')));
          expect(serves, at).toBeGreaterThan(0);
          expect(printedPour, at).toBeGreaterThan(0);
          expect(printedPour, at).toBeLessThanOrEqual(pour + 1e-9);
          expect(serves * printedPour, at).toBeLessThanOrEqual(said(rest) + 1e-6);
          expect(serves * printedPour, at).toBeLessThanOrEqual(Number(bottle));
          cleanup();
        }
      }
    }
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

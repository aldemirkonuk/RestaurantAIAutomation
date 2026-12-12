/**
 * r115 menu-r115-g3: the guest's find on a long menu. Shown only from 30 lines; folds case,
 * accents and the Turkish i; matches name, second name, description and heading (not prices);
 * ANDs with the marks chips; empty sections and their bar chips go; Escape clears; no autofocus.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { GuestSheet, type GuestMenu } from './MenuGuestView';
import { FIND_MIN_LINES, foldFind } from './MenuGuestFind';

type L = GuestMenu['sections'][number]['lines'][number];
const line = (name: string, extra: Partial<L> = {}): L => ({
  name,
  description: null,
  marks: [],
  prices: [{ label: null, amount: 100 }],
  ...extra,
});
/** A menu of `total` lines: the named ones first, the rest filler in a third section. */
function menuOf(total: number): GuestMenu {
  const named: L[] = [
    line('Barolo 2016', { description: 'Nebbiolo, Piemonte', marks: ['GF'] }),
    line('Barbaresco', { marks: ['GF'] }),
    line('Rakı', { nameAlt: 'Raki anise', marks: ['V'] }),
    line('Café Noir', { description: 'with fresh cream' }),
  ];
  const fill = Array.from({ length: Math.max(0, total - named.length - 1) }, (_, i) => line(`Plain ${i}`));
  return {
    state: 'ready',
    house: { name: 'Meyhane A' },
    currency: 'TRY',
    sections: [
      { heading: 'Red wine', lines: named.slice(0, 2) },
      { heading: 'Spirits', lines: [named[2], named[3]] },
      { heading: 'Cellar', lines: [line('Zin', { prices: [{ label: null, amount: 777 }] }), ...fill] },
    ],
  };
}
function Host({ menu }: { menu: GuestMenu }) {
  const [chosen, setChosen] = useState<string[]>([]);
  return <GuestSheet menu={menu} chosen={chosen} onChoose={setChosen} />;
}
const type = (v: string) => fireEvent.change(screen.getByTestId('menu-guest-find-input'), { target: { value: v } });
const said = () => screen.getByTestId('menu-guest-find-said').textContent;

afterEach(cleanup);

describe('the find box threshold', () => {
  it('is not there at 29 lines and is there at 30', () => {
    expect(FIND_MIN_LINES).toBe(30);
    render(<Host menu={menuOf(29)} />);
    expect(screen.queryByTestId('menu-guest-find')).toBeNull();
    cleanup();
    render(<Host menu={menuOf(30)} />);
    expect(screen.getByTestId('menu-guest-find')).toBeTruthy();
  });

  it('is a labelled search input, 16px, not autofocused', () => {
    render(<Host menu={menuOf(40)} />);
    const input = screen.getByLabelText('Find on the menu') as HTMLInputElement;
    expect(input.type).toBe('search');
    expect(document.activeElement).not.toBe(input);
    const css = readFileSync(join(__dirname, 'menu-guest-find.css'), 'utf8');
    expect(css).toMatch(/\.mdv-gfind__input\s*{[^}]*min-height: 44px/);
    expect(css).toMatch(/\.mdv-gfind__input\s*{[^}]*font-size: 16px/);
  });
});

describe('what it matches', () => {
  it('folds: RAKI finds Rakı, cafe finds Café', () => {
    expect(foldFind('Rakı')).toBe('raki');
    expect(foldFind('İSTANBUL')).toBe('istanbul');
    render(<Host menu={menuOf(40)} />);
    type('RAKI');
    expect(within(document.body).getByText('Rakı')).toBeTruthy();
    expect(said()).toBe('1 line matches ‘RAKI’.');
    type('cafe noir');
    expect(within(document.body).getByText(/Café Noir/)).toBeTruthy();
    type('CAFÉ NOIR');
    expect(said()).toBe('1 line matches \u2018CAFÉ NOIR\u2019.');
  });

  it('matches the second name and the description', () => {
    render(<Host menu={menuOf(40)} />);
    type('anise');
    expect(said()).toBe('1 line matches ‘anise’.');
    type('nebbiolo');
    expect(said()).toBe('1 line matches ‘nebbiolo’.');
  });

  it('says how many lines match, and a heading match shows the whole section', () => {
    render(<Host menu={menuOf(40)} />);
    type('barolo');
    expect(said()).toBe('1 line matches ‘barolo’.');
    type('bar');
    expect(said()).toBe('2 lines match ‘bar’.');
    type('spirits');
    expect(said()).toBe('2 lines match ‘spirits’.');
    expect(screen.getByText('Rakı')).toBeTruthy();
    expect(screen.getByText(/Café Noir/)).toBeTruthy();
  });

  it('does not match prices', () => {
    render(<Host menu={menuOf(40)} />);
    type('777');
    expect(said()).toBe('Nothing on the menu matches ‘777’.');
  });

  it('says nothing matches, with a 44px Show every line that clears it', () => {
    render(<Host menu={menuOf(40)} />);
    type('xyz');
    expect(said()).toBe('Nothing on the menu matches ‘xyz’.');
    expect(screen.getByTestId('menu-guest-find-said').getAttribute('role')).toBe('status');
    fireEvent.click(screen.getByTestId('menu-guest-find-reset'));
    expect((screen.getByTestId('menu-guest-find-input') as HTMLInputElement).value).toBe('');
    expect(said()).toBe('');
    expect(screen.queryByTestId('menu-guest-find-reset')).toBeNull();
    const css = readFileSync(join(__dirname, 'menu-guest-find.css'), 'utf8');
    expect(css).toMatch(/\.mdv-gfind__reset\s*{[^}]*min-height: 44px/);
  });

  it('Escape clears the box', () => {
    render(<Host menu={menuOf(40)} />);
    type('barolo');
    fireEvent.keyDown(screen.getByTestId('menu-guest-find-input'), { key: 'Escape' });
    expect((screen.getByTestId('menu-guest-find-input') as HTMLInputElement).value).toBe('');
  });
});

describe('with the section bar and the marks', () => {
  it('drops an empty section and its bar chip', () => {
    render(<Host menu={menuOf(40)} />);
    const bar = screen.getByRole('navigation');
    expect(within(bar).getAllByRole('button')).toHaveLength(3);
    type('barolo');
    expect(screen.queryByText('Spirits')).toBeNull();
    expect(screen.queryByText('Cellar')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('is ANDed with the marks chips', () => {
    // 6 marked lines are needed for chips: add GF and V lines in the filler.
    const m = menuOf(40);
    m.sections[2].lines.push(line('GF1', { marks: ['GF'] }), line('GF2', { marks: ['GF'] }), line('V1', { marks: ['V'] }), line('V2', { marks: ['V'] }));
    render(<Host menu={m} />);
    type('bar');
    expect(said()).toBe('2 lines match ‘bar’.');
    fireEvent.click(screen.getAllByTestId('menu-guest-mark').find((b) => b.textContent === 'V') as HTMLElement);
    expect(said()).toBe('No line matches ‘bar’ with the marks chosen.');
    fireEvent.click(screen.getAllByTestId('menu-guest-mark').find((b) => b.textContent === 'V') as HTMLElement);
    fireEvent.click(screen.getAllByTestId('menu-guest-mark').find((b) => b.textContent === 'GF') as HTMLElement);
    expect(said()).toBe('2 lines match ‘bar’.');
    type('barolo');
    expect(said()).toBe('1 line matches ‘barolo’.');
  });
});

describe('print and motion', () => {
  it('hides the box and prints the sentence, with no transition or animation', () => {
    const css = readFileSync(join(__dirname, 'menu-guest-find.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/@media print\s*{\s*\.mdv-gfind__row\s*{\s*display: none/);
    expect(css).not.toMatch(/transition|animation|@keyframes/);
    const tsx = readFileSync(join(__dirname, 'MenuGuestFind.tsx'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(tsx).not.toMatch(/axios|react-router|autoFocus/);
  });
});

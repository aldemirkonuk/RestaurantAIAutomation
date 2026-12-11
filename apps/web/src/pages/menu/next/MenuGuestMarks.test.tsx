/**
 * r114 menu-g4: the guest filters the menu by the marks it prints. Chips are the menu's own
 * tokens (case folded), on 2+ lines, at most 8, none under 6 marked lines; several chips = AND;
 * the sentence never says "free of"; empty sections and their bar chips go; no motion.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MenuGuestView } from './MenuGuestView';
import { markChoices, shownSentence, type MarkChoice } from './MenuGuestMarks';
import type { SheetSection } from './MenuSheetLayout';

const line = (name: string, marks: string[], extra: Record<string, unknown> = {}) => ({ name, description: null, marks, prices: [{ label: null, amount: 100 }], ...extra });
const menu = {
  state: 'ready',
  house: { name: 'Meyhane A' },
  currency: 'TRY',
  sections: [
    { heading: 'Soğuklar', lines: [line('Haydari', ['V', 'GF']), line('Ezme', ['v', 'gf', 'Spicy']), line('Lakerda', ['GF'])] },
    { heading: 'Sıcaklar', lines: [line('Börek', ['V']), line('Kalamar', [])] },
    { heading: 'Ana', lines: [line('Kuzu', ['GF'], { soldOut: true }), line('Köfte', [])] },
    { heading: 'Tatlı', lines: [line('Baklava', ['V', 'Nuts']), line('Sütlaç', ['V', 'GF'])] },
  ],
};

function open(body: unknown = menu) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, json: async () => body })));
  render(<MenuGuestView token={'A'.repeat(43)} />);
}
const names = () => screen.getAllByTestId('menu-print-line').map((l) => l.textContent?.split(/\s/)[0]);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sheet = (...lines: string[][]): SheetSection[] => [
  { heading: 'A', lines: lines.map((marks, i) => ({ key: String(i), name: `L${i}`, nameAlt: null, marks, soldOut: false, prices: [], description: null })) },
];
const keys = (c: MarkChoice[]) => c.map((x) => x.label);

describe('which marks earn a chip', () => {
  it('none under 6 marked lines; from 6 on, only tokens on 2 or more lines', () => {
    expect(markChoices(sheet(['V'], ['V'], ['GF'], ['GF'], ['V'], []))).toEqual([]);
    expect(keys(markChoices(sheet(['V'], ['V'], ['GF'], ['GF'], ['V'], ['Spicy'])))).toEqual(['V', 'GF']);
  });

  it('folds case: "gf" and "GF" are one chip, named as the menu first prints it, a line counted once', () => {
    const c = markChoices(sheet(['gf', 'GF'], ['GF'], ['V'], ['V'], ['V'], ['V']));
    expect(c).toEqual([
      { key: 'v', label: 'V', lines: 4 },
      { key: 'gf', label: 'gf', lines: 2 },
    ]);
  });

  it('at most 8 chips, the most-carried first, then the menu order', () => {
    const many = Array.from({ length: 10 }, (_, i) => `M${i}`);
    const c = markChoices(sheet(many, many, ['M9'], ['M9'], ['M9'], ['M9']));
    expect(c).toHaveLength(8);
    expect(keys(c)).toEqual(['M9', 'M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
  });

  it('the sentence never says free, one mark or several', () => {
    expect(shownSentence(3, ['GF'])).toBe('Showing the 3 lines the menu marks GF. A line without the mark may or may not suit; ask your server.');
    expect(shownSentence(1, ['GF', 'V', 'Nuts'])).toBe('Showing the 1 line the menu marks GF, V and Nuts. A line without these marks may or may not suit; ask your server.');
    expect(shownSentence(2, ['GF', 'V'])).not.toMatch(/free/i);
  });
});

describe('the guest filter on /m/:token', () => {
  it('offers the menu\'s own marks as 44 px pressed-state buttons, and says nothing until one is chosen', async () => {
    open();
    const chips = await screen.findAllByTestId('menu-guest-mark');
    expect(chips.map((c) => c.textContent)).toEqual(['V', 'GF']);
    for (const c of chips) {
      expect(c.tagName).toBe('BUTTON');
      expect(c).toHaveAttribute('aria-pressed', 'false');
      expect(c).toHaveClass('mdv-gmarks__chip');
    }
    expect(screen.getByTestId('menu-guest-marks-said')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('menu-guest-marks-said')).toHaveTextContent('');
    expect(screen.queryByTestId('menu-guest-marks-reset')).toBeNull();
    expect(names()).toHaveLength(9);
  });

  it('GF shows only the lines marked GF, in any case, keeps a sold-out line\'s words, and hides a section left empty', async () => {
    open();
    const gf = (await screen.findAllByTestId('menu-guest-mark'))[1];
    fireEvent.click(gf);
    expect(gf).toHaveAttribute('aria-pressed', 'true');
    expect(names()).toEqual(['Haydari', 'Ezme', 'Lakerda', 'Kuzu', 'Sütlaç']);
    expect(screen.getByTestId('menu-print-sold-out')).toBeInTheDocument();
    expect(screen.queryByText('Sıcaklar')).toBeNull();
    expect(screen.getByTestId('menu-guest-marks-said')).toHaveTextContent(
      'Showing the 5 lines the menu marks GF. A line without the mark may or may not suit; ask your server.',
    );
    const bar = screen.getByTestId('menu-guest-bar');
    expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Soğuklar', 'Ana', 'Tatlı']);
  });

  it('two chips mean a line carries both; fewer than 3 sections left hides the section bar', async () => {
    open();
    const [v, gf] = await screen.findAllByTestId('menu-guest-mark');
    fireEvent.click(v);
    fireEvent.click(gf);
    expect(names()).toEqual(['Haydari', 'Ezme', 'Sütlaç']);
    expect(screen.getByTestId('menu-guest-marks-said')).toHaveTextContent('Showing the 3 lines the menu marks V and GF.');
    expect(screen.queryByTestId('menu-guest-bar')).toBeNull();
  });

  it('"Show every line" puts every line back and un-presses the chips', async () => {
    open();
    fireEvent.click((await screen.findAllByTestId('menu-guest-mark'))[0]);
    expect(names()).toHaveLength(5);
    fireEvent.click(screen.getByTestId('menu-guest-marks-reset'));
    expect(names()).toHaveLength(9);
    expect(screen.getAllByTestId('menu-guest-mark').every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(screen.getByTestId('menu-guest-marks-said')).toHaveTextContent('');
  });

  it('a menu with few marks shows no chips at all', async () => {
    open({ ...menu, sections: [{ heading: null, lines: [line('A', ['V']), line('B', ['V']), line('C', [])] }] });
    await screen.findByTestId('menu-print-foot');
    expect(screen.queryByTestId('menu-guest-marks')).toBeNull();
  });
});

describe('the marks filter has no motion and is not printed', () => {
  const css = readFileSync(join(__dirname, 'menu-guest-marks.css'), 'utf8');
  it('no transition or animation in either mode', () => {
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/transition|animation|@keyframes/);
  });
  it('44 px chips; the chips are hidden in print', () => {
    expect(css).toMatch(/\.mdv-gmarks__chip,\s*\.mdv-gmarks__reset \{[^}]*min-height: 44px;/);
    expect(css).toMatch(/@media print \{\s*\.mdv-gmarks__chips \{ display: none; \}/);
  });
});

/**
 * r115 menu-g5: a line the current menu added reads "New" on the guest's menu, in words, with no motion.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MenuGuestView } from './MenuGuestView';

const menu = {
  state: 'ready',
  house: { name: 'Meyhane A' },
  currency: 'TRY',
  sections: [
    {
      heading: 'Tatlılar',
      lines: [
        { name: 'Baklava', description: null, marks: [], prices: [{ label: null, amount: 9 }], isNew: true },
        { name: 'Kunefe', description: null, marks: [], prices: [{ label: null, amount: 10 }] },
      ],
    },
  ],
};

function open(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, json: async () => body })));
  render(<MenuGuestView token={'A'.repeat(42) + '1'} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('New on the guest menu', () => {
  it('says New on the added line and on no other, beside its price', async () => {
    open(menu);
    const lines = await screen.findAllByTestId('menu-print-line');
    expect(within(lines[0]).getByTestId('menu-print-new').textContent?.trim()).toBe('New');
    expect(within(lines[0]).getByTestId('menu-print-price').textContent).toContain('9');
    expect(within(lines[1]).queryByTestId('menu-print-new')).toBeNull();
  });

  it('a menu with no new line shows no New at all', async () => {
    open({ ...menu, sections: [{ heading: 'Tatlılar', lines: [menu.sections[0].lines[1]] }] });
    await screen.findAllByTestId('menu-print-line');
    expect(screen.queryByTestId('menu-print-new')).toBeNull();
  });

  it('has no motion: its style names no transition or animation', () => {
    const css = readFileSync(join(__dirname, 'menu-print.css'), 'utf8');
    const rule = css.split('\n').find((l) => l.includes('.mdv-menu-print__new')) ?? '';
    expect(rule).not.toBe('');
    expect(rule).not.toMatch(/transition|animation|@keyframes/);
  });
});

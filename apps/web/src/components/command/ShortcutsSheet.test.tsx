/**
 * The `?` sheet names the reports keys (r113 g6): V, D, the arrows, Shift and the arrows, Space and Esc
 * all work on /reports and were written down nowhere.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ShortcutsSheet } from './ShortcutsSheet';

describe('ShortcutsSheet', () => {
  it('[REVERT-FAILS] has a Reports group with the six keys the page answers to', () => {
    render(<ShortcutsSheet open onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const group = within(dialog).getByText('Reports').parentElement as HTMLElement;
    const rows = within(group)
      .getAllByRole('listitem')
      .map((li) => [li.querySelector('kbd')!.textContent, li.querySelector('span')!.textContent]);
    expect(rows).toEqual([
      ['V', 'Open the focused cutting full screen, and close it again'],
      ['D', 'In full screen, show just the drawing'],
      ['← / →', 'In full screen, the previous / next cutting'],
      ['⇧ ← / ⇧ →', 'On a till drawing, read a stretch of days'],
      ['Space', 'While arranging, pick up a cutting and set it down'],
      ['Esc', 'Close full screen'],
    ]);
  });

  it('renders nothing while closed', () => {
    const { container } = render(<ShortcutsSheet open={false} onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

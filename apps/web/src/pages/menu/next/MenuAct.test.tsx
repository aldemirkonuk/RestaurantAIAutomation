import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MenuAct } from './MenuAct';
import { MenuFold } from './MenuFold';

const two = (busy: boolean, failed: boolean, onClick = vi.fn()) => (
  <>
    <MenuAct busy={busy} failed={failed} done="Back on" onClick={onClick}>One</MenuAct>
    <MenuAct busy={busy} failed={failed} done="Back on" onClick={onClick}>Two</MenuAct>
  </>
);
const states = () => screen.getAllByRole('button').map((b) => b.dataset.state);

describe('a menu button answers where it was pressed', () => {
  it('only the pressed one is busy and ticks; the other waits, and a second press asks nothing', () => {
    const asked = vi.fn();
    const { rerender } = render(two(false, false, asked));
    fireEvent.click(screen.getByRole('button', { name: /One/ }));
    rerender(two(true, false, asked));
    expect(states()).toEqual(['busy', 'idle']);
    expect(screen.getAllByRole('button')[1]).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(asked).toHaveBeenCalledTimes(1);
    rerender(two(false, false, asked));
    expect(states()).toEqual(['done', 'idle']);
  });

  it('a refusal is never a tick', () => {
    const { rerender } = render(two(false, false));
    fireEvent.click(screen.getAllByRole('button')[0]);
    rerender(two(true, false));
    rerender(two(false, true));
    expect(states()).toEqual(['failed', 'idle']);
  });

  it('a busy request nobody pressed here for says nothing here', () => {
    const { rerender } = render(two(true, false));
    rerender(two(false, false));
    expect(states()).toEqual(['idle', 'idle']);
  });
});

it('a fold is a native details, so a jump to a line inside it can open it', () => {
  render(<MenuFold label="Price changes (3)"><p>Barolo</p></MenuFold>);
  const fold = screen.getByText('Barolo').closest('details')!;
  expect(fold.open).toBe(false);
  fold.open = true;
  expect(screen.getByText('Barolo')).toBeVisible();
});

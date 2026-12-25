/**
 * Out, still on the menu (r113 inventory g3): when the good is out, the drawer
 * lists the current menu lines that need it and marks them sold out one by one
 * through the live writer, each line keeping its own answer; "Put them back"
 * clears only the marks this press made; reduced motion animates nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MenuReach } from '../../../services/api/inventory';

const api = vi.hoisted(() => ({ reach: vi.fn(), soldOut: vi.fn() }));
vi.mock('../../../services/api/inventory', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getItemMenuReach: api.reach }));
vi.mock('../../../services/api/menus', async (orig) => ({ ...(await orig<Record<string, unknown>>()), setMenuLineSoldOut: api.soldOut }));

import OutStillOnMenu, { NOT_KNOWN_ELSE, UNDO_MS, isOut, summaryOf } from './OutStillOnMenu';

const line = (id: string, over: Partial<MenuReach['lines'][number]> = {}) => ({
  menuItemId: id,
  name: id,
  via: 'drink' as const,
  throughName: 'Negroni',
  soldOutUntil: null,
  ...over,
});
const reach = (lines: MenuReach['lines'], unread: string[] = []): MenuReach => ({
  currentMenus: 1,
  lines,
  unread,
  readable: { itself: true, drink: true, dish: true, component: true, soldOut: true },
});
const httpError = (status: number) => Object.assign(new Error(`status ${status}`), { response: { status } });

function draw(out = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <OutStillOnMenu restaurantId="r1" itemId="i1" out={out} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.reach.mockReset();
  api.soldOut.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Out, still on the menu', () => {
  it('is not read and not shown while the good is not out', () => {
    draw(false);
    expect(api.reach).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ivd-outreach')).toBeNull();
  });

  it('lists the lines with their state; a line already sold out is not offered again', async () => {
    api.reach.mockResolvedValue(reach([line('Negroni'), line('Gin & Tonic', { via: 'itself', throughName: null }), line('Spritz', { soldOutUntil: '2026-12-08T02:00:00Z' })]));
    draw();
    expect(await screen.findByText('Out, still on the menu: 2 lines')).toBeTruthy();
    expect(screen.getByTestId('ivd-outreach-state-Spritz').textContent).toBe('Sold out today');
    expect(screen.getByRole('button', { name: 'Mark these 2 sold out today' })).toBeTruthy();
    expect(screen.getByText(NOT_KNOWN_ELSE)).toBeTruthy();
  });

  it('marks one by one in sequence; a partial 409 keeps its own answer and the summary counts it', async () => {
    api.reach.mockResolvedValue(reach([line('A'), line('B'), line('C')]));
    const order: string[] = [];
    let inFlight = 0;
    api.soldOut.mockImplementation(async (_r: string, id: string, on: boolean) => {
      inFlight++;
      expect(inFlight).toBe(1); // never two at once
      order.push(`${id}:${on}`);
      await Promise.resolve();
      inFlight--;
      if (id === 'B') throw httpError(409);
      return { menuItemId: id, soldOut: true, until: 'x', changed: true, said: '' };
    });
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark these 3 sold out today' }));
    expect(await screen.findByText('Marked 2 of 3; 1 is no longer on the current menu.')).toBeTruthy();
    expect(order).toEqual(['A:true', 'B:true', 'C:true']);
    expect(screen.getByTestId('ivd-outreach-state-B').textContent).toBe('No longer on the current menu');
    expect(screen.getByTestId('ivd-outreach-state-A').textContent).toBe('Marked sold out today');
  });

  it('"Put them back" clears only the marks this press made, not a line that was already sold out', async () => {
    api.reach.mockResolvedValue(reach([line('A'), line('B'), line('C')]));
    api.soldOut.mockImplementation(async (_r: string, id: string, on: boolean) => ({ menuItemId: id, soldOut: on, until: null, changed: id !== 'C', said: '' }));
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark these 3 sold out today' }));
    await screen.findByText('Marked 2 of 3; 1 was already sold out.');
    api.soldOut.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Put them back' }));
    await screen.findByText('Put 2 back on sale.');
    expect(api.soldOut.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ['A', false],
      ['B', false],
    ]);
  });

  it('"Put them back" is offered for 8 s, then goes', async () => {
    api.reach.mockResolvedValue(reach([line('A')]));
    api.soldOut.mockResolvedValue({ menuItemId: 'A', soldOut: true, until: null, changed: true, said: '' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark these 1 sold out today' }));
    await screen.findByTestId('ivd-outreach-undo');
    act(() => vi.advanceTimersByTime(UNDO_MS - 50));
    expect(screen.queryByTestId('ivd-outreach-undo')).not.toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(screen.queryByTestId('ivd-outreach-undo')).toBeNull();
  });

  it('an unread group is said, never "none"; a failed reach is said', async () => {
    api.reach.mockResolvedValue(reach([], ['Which drinks use this good could not be read.']));
    draw();
    expect(await screen.findByText('Which drinks use this good could not be read.')).toBeTruthy();
    cleanup();
    api.reach.mockRejectedValue(httpError(500));
    draw();
    await waitFor(() => expect(screen.getByTestId('ivd-outreach-unread').textContent).toMatch(/could not be read/));
  });

  it('out is a book at or below 0 or under a day of cover; an unread figure is not out', () => {
    expect(isOut({ stock: 0, runway: null })).toBe(true);
    expect(isOut({ stock: -2, runway: 5 })).toBe(true);
    expect(isOut({ stock: 3, runway: 0.9 })).toBe(true);
    expect(isOut({ stock: 3, runway: 1 })).toBe(false);
    expect(isOut({ stock: null, runway: null })).toBe(false);
    const drawer = readFileSync(join(__dirname, 'ItemDrawer.tsx'), 'utf8');
    expect(drawer).toMatch(/outReach=\{[\s\S]*out: isOut\(row\)/);
  });

  it('the summary words', () => {
    const m = new Map([
      ['a', 'marked'],
      ['b', 'gone'],
      ['c', 'failed'],
    ] as const);
    expect(summaryOf(new Map(m), 3)).toBe('Marked 1 of 3; 1 is no longer on the current menu; 1 could not be marked.');
  });

  it('motion: inks and the undo rise only under no-preference; on the house tokens; no exit animation', () => {
    const css = readFileSync(join(__dirname, 'item-drawer.css'), 'utf8');
    const from = css.indexOf('/* Out, still on the menu');
    const last = css.indexOf('@keyframes ivd-outreach-undo', from);
    const block = css.slice(from, css.indexOf('\n}\n', css.indexOf('\n  }\n}', last)) + 3);
    const gated = block.slice(block.indexOf('@media (prefers-reduced-motion: no-preference)'), block.indexOf('@keyframes ivd-outreach-ink'));
    expect(gated).toMatch(/\.ivd-outreach-ink \{\s*animation: ivd-outreach-ink var\(--dur-hover\) var\(--ease-house\) backwards;/);
    expect(gated).toMatch(/\.ivd-outreach-undo \{\s*animation: ivd-outreach-undo var\(--dur-hover\) var\(--ease-house\) backwards;/);
    // Outside the no-preference block nothing animates (reduced motion = none).
    const outside = block.replace(gated, '');
    expect(outside).not.toMatch(/animation:|transition:/);
    expect(block).toMatch(/translateY\(4px\)/);
  });

  it('the ink is staggered 30 ms and capped at 6; the button holds its width while marking', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    api.reach.mockResolvedValue(reach(ids.map((i) => line(i))));
    let release: () => void = () => {};
    const first = new Promise<void>((r) => (release = r));
    api.soldOut.mockImplementation(async (_r: string, id: string) => {
      if (id === 'a') await first;
      return { menuItemId: id, soldOut: true, until: null, changed: true, said: '' };
    });
    draw();
    const btn = await screen.findByRole('button', { name: 'Mark these 8 sold out today' });
    Object.defineProperty(btn, 'offsetWidth', { value: 212, configurable: true });
    fireEvent.click(btn);
    const marking = (await screen.findByText('Marking…')).closest('button')!;
    expect(marking).toHaveAttribute('data-state', 'busy');
    expect(marking.style.minWidth).toBe('212px');
    release();
    await screen.findByText('Marked 8 of 8.');
    const delays = ids.map((i) => (screen.getByTestId(`ivd-outreach-state-${i}`) as HTMLElement).style.animationDelay);
    expect(delays).toEqual(['0ms', '30ms', '60ms', '90ms', '120ms', '150ms', '180ms', '180ms']);
  });
});

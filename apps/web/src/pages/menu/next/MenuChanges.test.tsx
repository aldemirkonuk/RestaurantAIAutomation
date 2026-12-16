/**
 * r111 menu-g5: the "What changed since <day>" fold on /menu. Read-only, for any
 * member, lists the diff in the plan's words, says a failed read, says nothing
 * when the current menu replaced none, and moves nothing but an `ink` arrival.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuChanges } from './MenuChanges';
import { getMenuChanges } from '../../../services/api/menus';

vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getMenuChanges: vi.fn() };
});

const DIFF = {
  changed: [{ name: 'Adana', section: 'main', priceKind: 'bottle' as const, wasMinor: 2000, nowMinor: 2400, how: 'moved' as const }],
  added: [{ name: 'Baklava', section: 'dessert' }],
  gone: [{ name: 'Pasta', section: 'main' }],
  notCompared: [],
};

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuChanges menuId="m1" currency="USD" />
    </QueryClientProvider>,
  );
}

describe('MenuChanges', () => {
  it('holds its 44 px and gap from first paint, before the read settles, and keeps them after (r113 menu-r113-4a)', async () => {
    let settle!: (v: { since: string; diff: typeof DIFF }) => void;
    vi.mocked(getMenuChanges).mockReturnValue(new Promise((r) => (settle = r)));
    renderIt();
    const room = screen.getByTestId('menu-changes-room');
    expect(room.style.minHeight).toBe('44px');
    expect(room.style.marginTop).toBe('10px');
    expect(screen.queryByTestId('menu-changes')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    settle({ since: '2026-11-28T10:00:00Z', diff: DIFF });
    await screen.findByRole('button', { name: /What changed since/ });
    expect(screen.getByTestId('menu-changes-room')).toBe(room);
    expect(room.style.minHeight).toBe('44px');
  });

  it('is shut at first, names the day, and lists the diff when opened', async () => {
    vi.mocked(getMenuChanges).mockResolvedValue({ since: '2026-11-28T10:00:00Z', diff: DIFF });
    renderIt();
    const toggle = await screen.findByRole('button', { name: /What changed since 2026-11-28/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.style.minHeight).toBe('44px');
    expect(screen.queryByText(/New: Baklava/)).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('New: Baklava')).toBeInTheDocument();
    expect(screen.getByText('Not on this menu: Pasta')).toBeInTheDocument();
    expect(screen.getByText(/Adana: .*20.* -> .*24/)).toBeInTheDocument();
    expect(getMenuChanges).toHaveBeenCalledWith('m1');
  });

  it('is read-only: the only control is the fold itself', async () => {
    vi.mocked(getMenuChanges).mockResolvedValue({ since: '2026-11-28T10:00:00Z', diff: DIFF });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: /What changed since/ }));
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('shows nothing when the current menu replaced none', async () => {
    vi.mocked(getMenuChanges).mockResolvedValue({ since: '2026-11-28T10:00:00Z', diff: null });
    const { container } = renderIt();
    await waitFor(() => expect(getMenuChanges).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector('[data-testid="menu-changes"]')).toBeNull();
    expect(screen.getByTestId('menu-changes-room')).toBeEmptyDOMElement();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says a failed read, never an empty list (ADR 0020)', async () => {
    vi.mocked(getMenuChanges).mockRejectedValue(new Error('500'));
    renderIt();
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be read/);
  });

  it('opens on the ink arrival only: no height, no transition on the body, none under reduced motion', async () => {
    vi.mocked(getMenuChanges).mockResolvedValue({ since: '2026-11-28T10:00:00Z', diff: DIFF });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: /What changed since/ }));
    const body = document.getElementById('menu-changes-body')!;
    expect(body.className).toContain('mdv-row');
    expect(body.getAttribute('data-new')).toBe('true');
    const css = readFileSync(join(__dirname, 'menu-rows.css'), 'utf8');
    expect(css).toMatch(/\.mdv-row\[data-new='true'\]\s*\{\s*animation: mdv-row-ink 160ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.mdv-row\[data-new='true'\]\s*\{\s*animation: none/);
    const src = readFileSync(join(__dirname, 'MenuChanges.tsx'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(src).not.toMatch(/height|grid-template-rows|transition|\.animate\(/);
  });
});

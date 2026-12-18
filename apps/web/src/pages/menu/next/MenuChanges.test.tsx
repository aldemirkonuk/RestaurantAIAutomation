/**
 * r111 menu-g5: the "What changed since <day>" fold on /menu. Read-only, for any
 * member, lists the diff in the plan's words, says a failed read, says nothing
 * when the current menu replaced none, and moves nothing but an `ink` arrival.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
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

const SINCE = '2026-11-28T10:00:00Z';

function renderIt(props: { since?: string | null; unread?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuChanges menuId="m1" currency="USD" since={props.since === undefined ? SINCE : props.since} unread={props.unread} />
    </QueryClientProvider>,
  );
}

describe('MenuChanges', () => {
  it('shows the 44 px cue on first paint with no changes read, and holds its room (r113 menu-r113-g7, 4a)', () => {
    vi.mocked(getMenuChanges).mockReset();
    renderIt();
    const room = screen.getByTestId('menu-changes-room');
    expect(room.style.minHeight).toBe('44px');
    expect(room.style.marginTop).toBe('10px');
    const cue = screen.getByRole('button', { name: /What changed since 2026-11-28/ });
    expect(cue.style.minHeight).toBe('44px');
    expect(getMenuChanges).not.toHaveBeenCalled();
  });

  it('is shut at first, reads the diff on the first open only, and lists it', async () => {
    vi.mocked(getMenuChanges).mockReset();
    vi.mocked(getMenuChanges).mockResolvedValue({ since: SINCE, diff: DIFF });
    renderIt();
    const toggle = screen.getByRole('button', { name: /What changed since 2026-11-28/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/New: Baklava/)).toBeNull();
    expect(getMenuChanges).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('New: Baklava')).toBeInTheDocument();
    expect(screen.getByText('Not on this menu: Pasta')).toBeInTheDocument();
    expect(screen.getByText(/Adana: .*20.* -> .*24/)).toBeInTheDocument();
    expect(getMenuChanges).toHaveBeenCalledTimes(1);
    expect(getMenuChanges).toHaveBeenCalledWith('m1');
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(getMenuChanges).toHaveBeenCalledTimes(1);
  });

  it('inside the opened fold, says it is reading, then says a failure in words (ADR 0020)', async () => {
    vi.mocked(getMenuChanges).mockReset();
    let fail!: (e: Error) => void;
    vi.mocked(getMenuChanges).mockReturnValue(new Promise((_, rej) => (fail = rej)));
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: /What changed since/ }));
    expect(screen.getByRole('status')).toHaveTextContent('Reading what changed…');
    expect(screen.queryByTestId('menu-changes-list')).toBeNull();
    fail(new Error('500'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be read/);
    expect(screen.queryByTestId('menu-changes-list')).toBeNull();
  });

  it('turns a chevron element, not a glyph, and the glyphs are gone', () => {
    vi.mocked(getMenuChanges).mockReset();
    renderIt();
    const cue = screen.getByRole('button', { name: /What changed since/ });
    expect(cue.querySelector('.mdv-fold__chev')).not.toBeNull();
    expect(cue.textContent).not.toMatch(/[▸▾]/);
    const css = readFileSync(join(__dirname, '../../../components/mudavym/drop-zone.css'), 'utf8');
    expect(css).toMatch(/\.mdv-fold__chev\s*\{[^}]*transform: rotate\(45deg\)[^}]*transition: transform 220ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
    expect(css).toMatch(/aria-expanded='true'\] \.mdv-fold__chev\s*\{\s*transform: rotate\(225deg\)/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.mdv-fold__chev,[\s\S]*transition: none/);
  });

  it('r114 g3: inside the open fold, a 44 px "Print these changes" link goes to the print page; shut, there is none', async () => {
    vi.mocked(getMenuChanges).mockResolvedValue({ since: SINCE, diff: DIFF });
    renderIt();
    expect(screen.queryByTestId('menu-changes-print-link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /What changed since/ }));
    const link = await screen.findByRole('link', { name: 'Print these changes' });
    expect(link).toHaveAttribute('href', '/menu/changes/print');
    expect(link).toHaveStyle({ minHeight: '44px' });
  });

  it('is read-only: the only control is the fold itself', async () => {
    vi.mocked(getMenuChanges).mockResolvedValue({ since: '2026-11-28T10:00:00Z', diff: DIFF });
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: /What changed since/ }));
    await screen.findByText('New: Baklava');
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('shows nothing, and reads nothing, when the current menu replaced none', async () => {
    vi.mocked(getMenuChanges).mockReset();
    const { container } = renderIt({ since: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector('[data-testid="menu-changes"]')).toBeNull();
    expect(screen.getByTestId('menu-changes-room')).toBeEmptyDOMElement();
    expect(getMenuChanges).not.toHaveBeenCalled();
  });

  it('says in words when the gateway could not tell, never nothing (ADR 0020)', () => {
    vi.mocked(getMenuChanges).mockReset();
    renderIt({ since: null, unread: true });
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be read/);
    expect(screen.queryByRole('button')).toBeNull();
    expect(getMenuChanges).not.toHaveBeenCalled();
  });

  it('opens on the ink arrival only: no height, no transition on the body, none under reduced motion', async () => {
    vi.mocked(getMenuChanges).mockResolvedValue({ since: '2026-11-28T10:00:00Z', diff: DIFF });
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: /What changed since/ }));
    const body = await screen.findByTestId('menu-changes-list');
    expect(document.getElementById('menu-changes-body')).not.toBeNull();
    expect(body.className).toContain('mdv-row');
    expect(body.getAttribute('data-new')).toBe('true');
    const css = readFileSync(join(__dirname, 'menu-rows.css'), 'utf8');
    expect(css).toMatch(/\.mdv-row\[data-new='true'\]\s*\{\s*animation: mdv-row-ink 160ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.mdv-row\[data-new='true'\]\s*\{\s*animation: none/);
    const src = readFileSync(join(__dirname, 'MenuChanges.tsx'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(src).not.toMatch(/height|grid-template-rows|transition|\.animate\(/);
  });
});

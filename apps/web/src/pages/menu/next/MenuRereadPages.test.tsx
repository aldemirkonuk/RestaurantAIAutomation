/**
 * r114 menu (DD-r113-26): a kept draft whose read missed pages reads them again,
 * into the same draft. The button is under the draft's warnings on /menu, for
 * an owner or a manager; what it did is said in words; no motion.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuRereadPages, hasMissedPages, pagesWords, rereadWords } from './MenuRereadPages';
import { MenuVersions } from './MenuVersions';
import { getMenuReread, listMenuVersions, rereadMenuPages, type MenuReread, type MenuVersion } from '../../../services/api/menus';

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRole: 'owner', user: { role: 'owner' } }) }));
vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'USD' }));
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, listMenuVersions: vi.fn(), getMenuReread: vi.fn(), rereadMenuPages: vi.fn() };
});

const NONE: MenuReread = { menuId: 'm1', state: 'none', missed: [{ first: 7, last: 9 }], unranged: 0, outcome: null };
const DONE: MenuReread = { menuId: 'm1', state: 'done', missed: [], unranged: 0, outcome: { at: '2026-12-07T20:00:00Z', pages: [{ first: 7, last: 9 }], added: 1, same: 1, failure: null } };

function renderIt(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={client}>
      <MenuRereadPages menuId="m1" />
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  vi.mocked(getMenuReread).mockReset();
  vi.mocked(rereadMenuPages).mockReset();
  vi.mocked(listMenuVersions).mockReset();
});

describe('MenuRereadPages', () => {
  it('names the missed pages on a 44 px button, starts the re-read once, then says what it added and reads the list again', async () => {
    vi.mocked(getMenuReread).mockResolvedValueOnce(NONE);
    vi.mocked(rereadMenuPages).mockResolvedValue({ ...NONE, state: 'reading' });
    const client = renderIt();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const go = await screen.findByRole('button', { name: 'Read pages 7-9 again' });
    expect(go.style.minHeight).toBe('44px');
    fireEvent.click(go);
    await waitFor(() => expect(screen.getByTestId('menu-reread-go')).toHaveTextContent('Reading the missed pages again…'));
    expect(screen.getByTestId('menu-reread-go')).toBeDisabled();
    fireEvent.click(screen.getByTestId('menu-reread-go'));
    expect(rereadMenuPages).toHaveBeenCalledTimes(1);
    expect(rereadMenuPages).toHaveBeenCalledWith('m1');
    vi.mocked(getMenuReread).mockResolvedValue(DONE);
    await client.refetchQueries({ queryKey: ['menu', 'reread', 'm1'] });
    expect((await screen.findByTestId('menu-reread-said')).textContent).toBe('Read pages 7-9 again: 1 line added, 1 already on the draft.');
    expect(spy).toHaveBeenCalledWith({ queryKey: ['menu', 'versions'] });
  });

  it('asks again while it reads, and stops asking once it has ended', async () => {
    vi.mocked(getMenuReread).mockResolvedValueOnce({ ...NONE, state: 'reading' }).mockResolvedValue(DONE);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MenuRereadPages menuId="m1" pollMs={20} />
      </QueryClientProvider>,
    );
    expect((await screen.findByTestId('menu-reread-said')).textContent).toBe('Read pages 7-9 again: 1 line added, 1 already on the draft.');
    const asked = vi.mocked(getMenuReread).mock.calls.length;
    expect(asked).toBe(2);
    await new Promise((r) => setTimeout(r, 80));
    expect(vi.mocked(getMenuReread).mock.calls.length).toBe(asked);
  });

  it('a refusal is said in the gateway words', async () => {
    vi.mocked(getMenuReread).mockResolvedValue(NONE);
    vi.mocked(rereadMenuPages).mockRejectedValue({ response: { status: 409, data: { message: 'This menu is still being read. Wait for the read to finish, then read its missed pages again. Nothing was read.' } } });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Read pages 7-9 again' }));
    expect((await screen.findByTestId('menu-reread-refused')).textContent).toBe('This menu is still being read. Wait for the read to finish, then read its missed pages again. Nothing was read.');
  });

  it('a failed re-read is an alert in its own words, and the button is offered again', async () => {
    vi.mocked(getMenuReread).mockResolvedValue({ ...NONE, state: 'failed', outcome: { at: 'x', pages: [{ first: 7, last: 9 }], added: 0, same: 0, failure: "The missed pages were not read again: model refused. The draft's lines are as they were." } });
    renderIt();
    const said = await screen.findByTestId('menu-reread-said');
    expect(said).toHaveAttribute('role', 'alert');
    expect(said.textContent).toBe("The missed pages were not read again: model refused. The draft's lines are as they were.");
    expect(screen.getByRole('button', { name: 'Read pages 7-9 again' })).toBeEnabled();
  });

  it('words', () => {
    expect(hasMissedPages([{ kind: 'chunk_failed', pages: { first: 7, last: 9 } }])).toBe(true);
    expect(hasMissedPages([{ kind: 'truncated', pages: null }, { kind: 'page_cap', pages: { first: 121, last: 130 } }, { kind: 'ambiguous_price', pages: null }])).toBe(false);
    expect(pagesWords([{ first: 4, last: 4 }])).toBe('page 4');
    expect(pagesWords([{ first: 1, last: 3 }, { first: 5, last: 5 }, { first: 9, last: 12 }])).toBe('pages 1-3, 5 and 9-12');
    expect(rereadWords({ ...DONE, outcome: { ...DONE.outcome!, added: 0, same: 0, failure: 'Some pages could not be read again: x.' } })).toBe('Read pages 7-9 again: 0 lines added. Some pages could not be read again: x.');
    expect(rereadWords({ ...NONE, state: 'reading' })).toBeNull();
  });
});

describe('on /menu', () => {
  const version = (over: Partial<MenuVersion>) =>
    ({ menuId: 'm1', name: 'Wine List', status: 'draft', current: false, cadence: null, menuDate: null, menuDatePrecision: null, sourceMethod: 'scan', source: { kept: true, mime: 'application/pdf', bytes: 1, failure: null }, linesExtracted: 4, extractedAt: '2026-11-11T22:05:12.000Z', extractedBy: null, madeCurrentAt: null, madeCurrentBy: null, retiredAt: null, retiredBy: null, createdAt: '2026-11-11T22:05:12Z', readState: 'done', readWarnings: [{ kind: 'chunk_failed', pages: { first: 7, last: 9 } }], ...over }) as unknown as MenuVersion;

  async function list(v: MenuVersion, canManage = true) {
    vi.mocked(getMenuReread).mockResolvedValue(NONE);
    vi.mocked(listMenuVersions).mockResolvedValue({ versions: [v], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MenuVersions canManage={canManage} />
      </QueryClientProvider>,
    );
    await screen.findByTestId('menu-version-row');
  }

  it('offers it on a draft with missed pages, to a manager', async () => {
    await list(version({}));
    expect(await screen.findByRole('button', { name: 'Read pages 7-9 again' })).toBeInTheDocument();
  });

  it.each([
    ['the current menu', { status: 'active', current: true }, true],
    ['a draft still being read', { readState: 'reading' }, true],
    ['a draft whose missed pages name no page', { readWarnings: [{ kind: 'truncated', pages: null }] }, true],
    ['someone who cannot manage', {}, false],
  ])('not on %s', async (_what, over, canManage) => {
    await list(version(over as Partial<MenuVersion>), canManage as boolean);
    expect(screen.queryByTestId('menu-reread')).toBeNull();
  });
});

/**
 * r114 menu-6: a read the server holds shows how far it has got on a page that did not send it.
 * A reload, or another device, has no waiting call of its own, so the kept row asks the read's status
 * and says "Read pages 1-8 of 12"; a link's read says the same where it says it is reading.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuVersions } from './MenuVersions';
import {
  importMenuFromUrl,
  listMenuVersions,
  readMenuStatus,
  type MenuReadStatus,
  type MenuVersion,
} from '../../../services/api/menus';

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRole: 'owner', user: { role: 'owner' } }),
}));
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, listMenuVersions: vi.fn(), readMenuStatus: vi.fn(), importMenuFromUrl: vi.fn(), getMenuPlan: vi.fn() };
});

function reading(over: Partial<MenuVersion> = {}): MenuVersion {
  return {
    menuId: 'r1', name: null, status: 'draft', current: false, cadence: null, menuDate: null, menuDatePrecision: null,
    sourceMethod: 'scan', source: { kept: false, mime: null, bytes: null, failure: null }, linesExtracted: 0,
    readState: 'reading', readFailure: null, extractedAt: null, extractedBy: null, madeCurrentAt: null, madeCurrentBy: null,
    retiredAt: null, retiredBy: null, createdAt: new Date().toISOString(), ...over,
  } as MenuVersion;
}
const status = (over: Partial<MenuReadStatus> = {}): MenuReadStatus => ({
  menuId: 'r1', state: 'reading', failure: null, warnings: [], reply: null, progress: { pagesDone: 8, pagesTotal: 12 }, ...over,
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MenuVersions canManage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(listMenuVersions).mockReset();
  vi.mocked(readMenuStatus).mockReset();
  vi.mocked(importMenuFromUrl).mockReset();
  vi.mocked(listMenuVersions).mockResolvedValue({ current: null, lastUsed: null, versions: [reading()] });
});

describe('a read the server holds (r114 menu-6)', () => {
  it('on a reload the kept row says the pages the server has read', async () => {
    vi.mocked(readMenuStatus).mockResolvedValue(status());
    mount();
    expect(await screen.findByText('being read now')).toBeInTheDocument();
    expect(await screen.findByTestId('menu-version-pages')).toHaveTextContent('Read pages 1-8 of 12');
    expect(readMenuStatus).toHaveBeenCalledWith('r1');
  });

  it('says only "being read now" while the server knows no count', async () => {
    vi.mocked(readMenuStatus).mockResolvedValue(status({ progress: null }));
    mount();
    await screen.findByText('being read now');
    await waitFor(() => expect(readMenuStatus).toHaveBeenCalled());
    expect(screen.queryByTestId('menu-version-pages')).not.toBeInTheDocument();
    expect(screen.queryByTestId('menu-version-pages-failed')).not.toBeInTheDocument();
  });

  it('says the count could not be read when the status read fails (ADR 0020)', async () => {
    vi.mocked(readMenuStatus).mockRejectedValue(new Error('offline'));
    mount();
    expect(await screen.findByTestId('menu-version-pages-failed')).toHaveTextContent('The page count could not be read just now.');
  });

  it('a version that is not being read makes no status call', async () => {
    vi.mocked(listMenuVersions).mockResolvedValue({ current: null, lastUsed: null, versions: [reading({ readState: 'done' })] });
    mount();
    await screen.findAllByTestId('menu-version-row');
    expect(readMenuStatus).not.toHaveBeenCalled();
  });

  it('a link read passes its progress through and says the pages beside "Reading the menu from"', async () => {
    vi.mocked(listMenuVersions).mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    vi.mocked(importMenuFromUrl).mockImplementation((_url, labels) => {
      labels?.onReadProgress?.({ pagesDone: 3, pagesTotal: 9 });
      return new Promise(() => {});
    });
    mount();
    const input = await screen.findByRole('textbox', { name: /link/i });
    fireEvent.change(input, { target: { value: 'https://example.com/menu.pdf' } });
    fireEvent.click(await screen.findByRole('button', { name: /Read the menu from example\.com/ }));
    expect(await screen.findByTestId('menu-link-reading')).toHaveTextContent('Read pages 1-3 of 9');
  });
});

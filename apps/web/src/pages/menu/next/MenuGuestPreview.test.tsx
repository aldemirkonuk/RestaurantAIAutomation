/**
 * r115 menu-g2: "See it as guests will" for a kept menu. The preview draws the
 * guest's own sheet with a sticky note saying it is a preview; its foot never
 * says "current". The link opens a new tab from the review and from a kept row.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { formatMoney } from '@/lib/currency';
import MenuGuestPreview, { PREVIEW_NOTE, previewFoot } from './MenuGuestPreview';
import { currentFoot } from './MenuGuestView';
import { MenuVersions } from './MenuVersions';
import { MenuReviewScreen } from '../../../components/onboarding/MenuReviewScreen';
import { getMenuGuestPreview, listMenuVersions, type MenuVersion } from '../../../services/api/menus';

vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRole: 'staff', user: { role: 'staff' } }) }));
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getMenuGuestPreview: vi.fn(), listMenuVersions: vi.fn(), getMenuPlan: vi.fn(() => new Promise(() => {})) };
});

const MENU = '11111111-0000-4000-8000-000000000001';
const ready = {
  state: 'ready' as const,
  house: { name: 'Meyhane A' },
  currency: 'TRY',
  sections: [
    { heading: 'Kırmızı', lines: [{ name: 'Barolo', description: null, marks: [], prices: [{ label: 'Bottle', amount: 100 }] }] },
  ],
};

function withQuery(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}
function openPreview() {
  return withQuery(
    <MemoryRouter initialEntries={[`/menu/preview/${MENU}`]}>
      <Routes>
        <Route path="/menu/preview/:menuId" element={<MenuGuestPreview />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.mocked(getMenuGuestPreview).mockReset();
});

describe('the guest preview page', () => {
  it('reads this menu, and draws it with a sticky preview note, the guest sheet and prices', async () => {
    vi.mocked(getMenuGuestPreview).mockResolvedValue(ready);
    openPreview();
    const note = await screen.findByTestId('menu-guest-note');
    expect(getMenuGuestPreview).toHaveBeenCalledWith(MENU);
    expect(note.getAttribute('role')).toBe('note');
    expect(note.textContent).toBe('A preview: guests still see the current menu until this one is made current.');
    expect(note.style.position).toBe('sticky');
    expect(note.style.top).toBe('0px');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Meyhane A');
    expect(screen.getByTestId('menu-print-price').textContent).toBe(`Bottle ${formatMoney(100, 'TRY')}`);
  });

  it('its foot never says current; the live foot still does', async () => {
    vi.mocked(getMenuGuestPreview).mockResolvedValue(ready);
    openPreview();
    const foot = await screen.findByTestId('menu-print-foot');
    expect(foot.textContent).toBe(previewFoot('Meyhane A'));
    expect(foot.textContent).not.toMatch(/current/i);
    expect(currentFoot('Meyhane A')).toBe("Menu of Meyhane A. It is the house's current menu.");
    expect(PREVIEW_NOTE).toContain('current menu');
  });

  it('a menu with no lines says so; a menu that is not this house\'s says so in words', async () => {
    vi.mocked(getMenuGuestPreview).mockResolvedValue({ ...ready, sections: [] });
    openPreview();
    expect((await screen.findByTestId('menu-guest-preview-empty')).textContent).toBe('This menu has no lines to show.');
    cleanup();
    vi.mocked(getMenuGuestPreview).mockRejectedValue({ response: { status: 404, data: { message: 'No menu of this restaurant by that id.' } } });
    openPreview();
    expect((await screen.findByTestId('menu-guest-preview-failed')).textContent).toBe('This house has no menu by that id.');
  });
});

describe('the link that opens it', () => {
  const version = (over: Partial<MenuVersion>): MenuVersion => ({
    menuId: 'm1',
    name: 'Wine List',
    status: 'draft',
    current: false,
    cadence: null,
    menuDate: null,
    menuDatePrecision: null,
    sourceMethod: 'scan',
    source: { kept: false, mime: null, bytes: null, failure: null },
    linesExtracted: 4,
    extractedAt: '2026-12-10T10:00:00Z',
    extractedBy: null,
    madeCurrentAt: null,
    madeCurrentBy: null,
    retiredAt: null,
    retiredBy: null,
    createdAt: '2026-12-10T10:00:00Z',
    ...over,
  });

  it('a kept row that is not current carries it, opening a new tab; the current row and a failed read do not; staff see it', async () => {
    vi.mocked(listMenuVersions).mockResolvedValue({
      versions: [
        version({ menuId: 'kept-1' }),
        version({ menuId: 'cur-1', status: 'active', current: true, madeCurrentAt: '2026-12-01T10:00:00Z', extractedAt: '2026-12-01T09:00:00Z' }),
        version({ menuId: 'bad-1', readState: 'failed', readFailure: 'no lines', extractedAt: '2026-12-09T09:00:00Z' } as Partial<MenuVersion>),
      ],
      current: null,
      lastUsed: null,
      namesReadable: true,
      namesReason: null,
    } as never);
    withQuery(<MenuVersions canManage={false} />);
    await screen.findAllByTestId('menu-version-row');
    const links = screen.getAllByTestId('menu-version-preview');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/menu/preview/kept-1');
    expect(links[0].getAttribute('target')).toBe('_blank');
    expect(links[0].getAttribute('rel')).toBe('noopener');
    expect(links[0].textContent).toBe('See it as guests will');
    expect(links[0].style.minHeight).toBe('44px');
  });

  it('the review footer carries it, opening a new tab, so the review keeps its state', () => {
    withQuery(<MenuReviewScreen result={{ menuId: 'm9', itemsExtracted: 0, submissionsCreated: 0, items: [] } as never} onConfirm={vi.fn()} onSkip={vi.fn()} />);
    const link = screen.getByTestId('menu-review-preview');
    expect(link.getAttribute('href')).toBe('/menu/preview/m9');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
    expect(link.textContent).toBe('See it as guests will');
    expect(link.className).toContain('min-h-[44px]');
  });
});

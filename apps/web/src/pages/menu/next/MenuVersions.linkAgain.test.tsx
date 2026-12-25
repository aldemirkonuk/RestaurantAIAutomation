/**
 * r114 menu-g1, "Check the page again": a kept menu read from a web link shows
 * "Check <host> again" to an owner or a manager. The same page says so and
 * keeps nothing; a changed page says a new draft is being read and reads the
 * list again; a refusal is said in the gateway's words. Only the host is ever
 * on the page. The sentence settles (mdv-settle, none under reduced motion);
 * the button is a 44 px mdv-link.
 */
import { openLines } from './openLines.testkit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuVersions } from './MenuVersions';
import { getMenuPlan, listMenuVersions, readLinkAgain, type MenuVersion } from '../../../services/api/menus';

vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }));
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, listMenuVersions: vi.fn(), getMenuPlan: vi.fn(), readLinkAgain: vi.fn() };
});

const mockList = vi.mocked(listMenuVersions);
const mockAgain = vi.mocked(readLinkAgain);

function version(over: Partial<MenuVersion> = {}): MenuVersion {
  return {
    menuId: 'm1',
    name: 'Menu from menu.example',
    status: 'active',
    current: true,
    cadence: null,
    menuDate: null,
    menuDatePrecision: null,
    sourceMethod: 'scan',
    source: { kept: true, mime: 'text/plain', bytes: 1000, failure: null },
    linesExtracted: 12,
    extractedAt: '2026-11-30T10:00:00Z',
    extractedBy: null,
    madeCurrentAt: '2026-11-30T11:00:00Z',
    madeCurrentBy: null,
    retiredAt: null,
    retiredBy: null,
    createdAt: '2026-11-30T10:00:00Z',
    sourceHost: 'menu.example',
    ...over,
  };
}

function list(versions: MenuVersion[]) {
  return { versions, current: versions.find((v) => v.current) ?? null, lastUsed: null, namesReadable: true, namesReason: null, timezone: 'Europe/Istanbul' } as never;
}

function mount(canManage: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuVersions canManage={canManage} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockList.mockReset();
  mockAgain.mockReset();
  vi.mocked(getMenuPlan).mockReset();
  vi.mocked(getMenuPlan).mockImplementation(() => new Promise(() => {}));
});

describe('Check <host> again (r114 menu-g1)', () => {
  it('an owner or a manager sees it on a menu read from a link, by host only', async () => {
    mockList.mockResolvedValue(list([version(), version({ menuId: 'm2', current: false, status: 'draft', sourceHost: null, name: 'Sheet' })]));
    mount(true);
    await openLines();
    const buttons = await screen.findAllByTestId('menu-version-link-again');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent('Check menu.example again');
    expect(buttons[0]).toHaveClass('cl-btn'); // 44 px on a phone: menu-touch-floor.test.ts
  });

  it('staff never see it', async () => {
    mockList.mockResolvedValue(list([version()]));
    mount(false);
    await openLines();
    expect(screen.queryByTestId('menu-version-link-again')).toBeNull();
  });

  it('a menu still being read offers no check', async () => {
    mockList.mockResolvedValue(list([version({ readState: 'reading', current: false, status: 'draft' })]));
    mount(true);
    await openLines();
    expect(screen.queryByTestId('menu-version-link-again')).toBeNull();
  });

  it('the same page says the day it was read on the house clock and that nothing new was kept', async () => {
    mockList.mockResolvedValue(list([version()]));
    mockAgain.mockResolvedValue({ menuId: 'm1', current: true, reopened: { readAt: '2026-11-30T22:30:00Z' }, itemsExtracted: 12, submissionsCreated: 0, items: [], warnings: [] } as never);
    mount(true);
    await openLines();
    fireEvent.click(screen.getByTestId('menu-version-link-again'));
    const said = await screen.findByTestId('menu-version-link-again-said');
    // 22:30 UTC on 30 Nov is 1 Dec in Istanbul: the house's day, not the device's.
    expect(said.textContent).toMatch(/^The page reads the same as when it was read on .*1.*\. Nothing new was kept\.$/);
    expect(said.textContent).not.toMatch(/30/);
    // Still said once the row is closed again.
    fireEvent.click(screen.getByRole('button', { name: /^More about/ }));
    await waitFor(() => expect(screen.queryByTestId('menu-version-link-again')).toBeNull());
    expect(screen.getByTestId('menu-version-link-again-said')).toBeInTheDocument();
    expect(said).toHaveAttribute('role', 'status');
    expect(said).toHaveClass('mdv-settle');
    expect(mockAgain).toHaveBeenCalledWith('m1');
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it('a changed page says a new draft is being read and reads the list again', async () => {
    mockList.mockResolvedValue(list([version()]));
    mockAgain.mockResolvedValue({ menuId: 'm3', current: false, reading: true, itemsExtracted: 0, submissionsCreated: 0, items: [], warnings: [] } as never);
    mount(true);
    await openLines();
    fireEvent.click(screen.getByTestId('menu-version-link-again'));
    expect(await screen.findByTestId('menu-version-link-again-said')).toHaveTextContent(/The page has changed\. It is being read as a new draft/);
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it("a refusal is said in the gateway's words", async () => {
    mockList.mockResolvedValue(list([version()]));
    mockAgain.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 409, data: { message: 'This menu was not read from a link.' } } }));
    mount(true);
    await openLines();
    fireEvent.click(screen.getByTestId('menu-version-link-again'));
    const err = await screen.findByTestId('menu-version-link-again-error');
    expect(err).toHaveTextContent('This menu was not read from a link.');
    expect(err).toHaveAttribute('role', 'alert');
  });

  it('its settle is none under reduced motion', () => {
    const css = readFileSync(join(__dirname, 'menu-settle.css'), 'utf8');
    expect(css.slice(css.indexOf('prefers-reduced-motion: reduce'))).toMatch(/\.mdv-settle \{\s*animation: none;/);
  });

  it('the old "cannot be asked again" comment is gone', () => {
    expect(readFileSync(join(__dirname, 'MenuVersions.tsx'), 'utf8')).not.toContain('A link read cannot be asked again yet');
  });
});

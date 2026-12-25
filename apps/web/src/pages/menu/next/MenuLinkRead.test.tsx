/** r111 menu-r111-6: the 'read it from a link' box on /menu (the web half of #2252, on POST /menus/import-url). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuLinkRead, httpsAddress } from './MenuLinkRead';
import { MenuVersions } from './MenuVersions';

vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }));
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return {
    ...actual,
    listMenuVersions: vi.fn(async () => ({ current: null, lastUsed: null, versions: [] })),
    importMenu: vi.fn(),
    importMenuFromUrl: vi.fn(),
  };
});
import { importMenu, importMenuFromUrl } from '../../../services/api/menus';

const mockLink = vi.mocked(importMenuFromUrl);

function mount(canManage: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuVersions canManage={canManage} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockLink.mockReset();
  vi.mocked(importMenu).mockReset();
});

describe('httpsAddress', () => {
  it('reads a bare domain as https, and an http site as https', () => {
    expect(httpsAddress(' meyhane.com.tr ')).toEqual({ url: 'https://meyhane.com.tr/', domain: 'meyhane.com.tr' });
    expect(httpsAddress('http://www.meyhane.com.tr/menu')).toEqual({ url: 'https://www.meyhane.com.tr/menu', domain: 'meyhane.com.tr' });
  });
  it('refuses what is no web address, another scheme, or a link carrying a password', () => {
    expect(httpsAddress('')).toBeNull();
    expect(httpsAddress('localhost')).toBeNull();
    expect(httpsAddress('ftp://meyhane.com.tr/menu.pdf')).toBeNull();
    expect(httpsAddress('https://ada:secret@meyhane.com.tr/')).toBeNull();
  });
});

describe('the link box names a published sheet (r114 menu-g2)', () => {
  it('says a sheet published as CSV can be read from its link', () => {
    render(<MenuLinkRead onRead={() => {}} reading={false} disabled={false} />);
    expect(screen.getByText('Or read it from a link (the menu page on your website, a PDF, or a sheet published as CSV)')).toBeInTheDocument();
  });
});

describe('the link box on /menu', () => {
  it('an owner or a manager reads a bare domain, and the read shows like any other', async () => {
    mockLink.mockResolvedValue({ menuId: 'm7', itemsExtracted: 3, submissionsCreated: 0, items: [] });
    mount(true);
    const box = await screen.findByLabelText(/Or read it from a link/);
    expect(screen.queryByRole('button', { name: /Read the menu from/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Use this link' })).toBeDisabled();
    fireEvent.change(box, { target: { value: 'meyhane.com.tr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the menu from meyhane.com.tr' }));
    await waitFor(() => expect(mockLink).toHaveBeenCalledWith('https://meyhane.com.tr/', expect.any(Object)));
    expect(await screen.findByTestId('menu-read-result')).toHaveTextContent('Read 3 lines and kept this menu.');
    expect(vi.mocked(importMenu)).not.toHaveBeenCalled();
  });

  it('a bare domain is never refused by the browser in silence: the form does not validate it', async () => {
    mount(true);
    await screen.findByLabelText(/Or read it from a link/);
    expect(screen.getByTestId('menu-link-read')).toHaveAttribute('novalidate');
  });

  it('says the reading line while the link is read, and the gateway\'s refusal after', async () => {
    let refuse: (e: unknown) => void = () => {};
    mockLink.mockReturnValue(new Promise((_, rej) => (refuse = rej)));
    mount(true);
    fireEvent.change(await screen.findByLabelText(/Or read it from a link/), { target: { value: 'https://meyhane.com.tr/menu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the menu from meyhane.com.tr' }));
    expect(await screen.findByTestId('menu-link-reading')).toHaveTextContent('Reading the menu from meyhane.com.tr…');
    refuse({ response: { status: 422, data: { message: 'That address is not on the public internet.' } } });
    expect(await screen.findByTestId('menu-read-error')).toHaveTextContent('The menu was not read: That address is not on the public internet.');
    expect(screen.queryByTestId('menu-link-reading')).toBeNull();
  });

  it('the said line comes into a held room: the room is there before the read and holds the refusal after', async () => {
    mockLink.mockRejectedValue({ response: { status: 422, data: { message: 'That address is not on the public internet.' } } });
    mount(true);
    const room = await screen.findByTestId('menu-read-said-room');
    expect(room).toHaveStyle({ minHeight: '44px' });
    expect(room).toBeEmptyDOMElement();
    fireEvent.change(await screen.findByLabelText(/Or read it from a link/), { target: { value: 'meyhane.com.tr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the menu from meyhane.com.tr' }));
    expect(await screen.findByTestId('menu-read-error')).toBeInTheDocument();
    expect(screen.getByTestId('menu-read-said-room')).toContainElement(screen.getByTestId('menu-read-error'));
    expect(screen.getByTestId('menu-read-said-room')).toHaveStyle({ minHeight: '44px' });
  });

  it('staff see no link box: the gateway refuses them (403)', async () => {
    mount(false);
    await screen.findByLabelText('Menu to read');
    expect(screen.queryByTestId('menu-link-read')).toBeNull();
  });
});

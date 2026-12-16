/**
 * r115 menu-r115-g4: the read form takes a pasted screenshot as a page. It listens while it
 * waits for a file, and stops while a read is under way.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuVersions } from './MenuVersions';
import { importMenu, listMenuVersions } from '../../../services/api/menus';

vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }));
vi.mock('../../../lib/menuPhotos', async () => {
  const actual = await vi.importActual<typeof import('../../../lib/menuPhotos')>('../../../lib/menuPhotos');
  return { ...actual, photoToJpegBase64: vi.fn(async (f: File) => `jpeg:${f.name}`), photosToPages: vi.fn(async (fs: File[]) => fs.map((f) => `jpeg:${f.name}`)) };
});
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, listMenuVersions: vi.fn(), importMenu: vi.fn(), getMenuPlan: vi.fn() };
});

const mockImport = vi.mocked(importMenu);
const paste = (...files: File[]) =>
  fireEvent.paste(document.body, {
    clipboardData: { items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })), files },
  });

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuVersions canManage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(listMenuVersions).mockResolvedValue({ current: null, lastUsed: null, versions: [] });
  mockImport.mockReset();
});
afterEach(cleanup);

describe('pasting a page into the read form', () => {
  it('holds a pasted screenshot as a page and offers the read', async () => {
    mount();
    await screen.findByLabelText('Menu to read');
    paste(new File(['x'], 'image.png', { type: 'image/png' }));
    expect(await screen.findByText('Pasted page 1.png')).toBeTruthy();
    expect(screen.getByTestId('drop-pasted').textContent).toBe('Pasted 1 page.');
    expect(screen.getByRole('button', { name: 'Read this menu' })).toBeEnabled();
  });

  it('a second paste adds the next page', async () => {
    mount();
    await screen.findByLabelText('Menu to read');
    paste(new File(['x'], 'image.png', { type: 'image/png' }));
    await screen.findByText('Pasted page 1.png');
    paste(new File(['y'], 'image.png', { type: 'image/png' }));
    expect(await screen.findByText('2 pages')).toBeTruthy();
  });

  it('is not taken while a read is under way', async () => {
    mockImport.mockReturnValue(new Promise(() => {}));
    mount();
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    await screen.findByText('menu.pdf');
    paste(new File(['x'], 'image.png', { type: 'image/png' }));
    expect(screen.queryByText('2 pages')).toBeNull();
    expect(screen.getByText('menu.pdf')).toBeTruthy();
  });
});

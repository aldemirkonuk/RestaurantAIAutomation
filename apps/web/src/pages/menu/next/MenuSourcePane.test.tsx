import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MenuSourcePane, SOURCE_PANE_HEIGHT } from './MenuSourcePane';
import { getMenuSourceUrl } from '../../../services/api/menus';

vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getMenuSourceUrl: vi.fn() };
});
const mockUrl = vi.mocked(getMenuSourceUrl);

function Harness({ mime, canManage = true }: { mime: string | null; canManage?: boolean }) {
  const [open, setOpen] = useState(false);
  return <MenuSourcePane menuId="m-1" mime={mime} open={open} onToggle={() => setOpen((o) => !o)} canManage={canManage} />;
}
function mount(mime: string | null, canManage = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness mime={mime} canManage={canManage} />
    </QueryClientProvider>,
  );
}

beforeEach(() => mockUrl.mockReset());
afterEach(() => vi.useRealTimers());

describe('MenuSourcePane -- the kept menu beside the lines (r107 menu-8)', () => {
  it('asks for no link until it is opened, then shows a photo as a photo', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.jpg', expiresInSeconds: 60, mime: 'image/jpeg' });
    mount('image/jpeg');
    expect(mockUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    const img = await screen.findByAltText('The kept menu, as it was read');
    expect(img).toHaveAttribute('src', 'https://files.example/m-1.jpg');
    expect(mockUrl).toHaveBeenCalledWith('m-1');
  });

  it('keeps the link while it is fresh and does not re-sign it when the window regains focus, so the file is not reloaded', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.pdf?t=1', expiresInSeconds: 300, mime: 'application/pdf' });
    mount('application/pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    const frame = await screen.findByTitle('The kept menu, as it was read');
    const away = (ms: number) => {
      vi.setSystemTime(Date.now() + ms);
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    };
    // Past the old 60 s window, inside the 300 s the link lives: hiding and showing again reuses it.
    fireEvent.click(screen.getByRole('button', { name: 'Hide the kept menu' }));
    vi.setSystemTime(Date.now() + 120_000);
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    await Promise.resolve();
    expect(mockUrl).toHaveBeenCalledTimes(1);
    away(0);
    // Even once it is stale, coming back to the tab is not a reason to re-sign it.
    away(400_000);
    await Promise.resolve();
    expect(mockUrl).toHaveBeenCalledTimes(1);
    expect(frame).toHaveAttribute('src', 'https://files.example/m-1.pdf?t=1');
  });

  it('holds the room before the link comes back, and shows a PDF in a frame', async () => {
    let resolve: (v: { url: string; expiresInSeconds: number; mime: string | null }) => void = () => {};
    mockUrl.mockReturnValue(new Promise((r) => (resolve = r)));
    mount('application/pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    const region = screen.getByRole('region', { name: 'The kept menu' });
    expect(region.style.height).toBe(`${SOURCE_PANE_HEIGHT}px`);
    expect(region).toHaveTextContent('Getting the kept menu…');
    resolve({ url: 'https://files.example/m-1.pdf', expiresInSeconds: 60, mime: 'application/pdf' });
    expect(await screen.findByTitle('The kept menu, as it was read')).toHaveAttribute('src', 'https://files.example/m-1.pdf');
  });

  it('keeps the region at one fixed height for a photo too, so the lines below never move when it decodes', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.jpg', expiresInSeconds: 300, mime: 'image/jpeg' });
    mount('image/jpeg');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    const region = screen.getByRole('region', { name: 'The kept menu' });
    expect(region.style.height).toBe(`${SOURCE_PANE_HEIGHT}px`);
    const img = await screen.findByAltText('The kept menu, as it was read');
    expect(region.style.height).toBe(`${SOURCE_PANE_HEIGHT}px`);
    expect(region.style.minHeight).toBe('');
    expect(img.style.height).toBe('100%');
    expect(img.style.objectFit).toBe('contain');
    expect(screen.getByRole('link', { name: 'Open full size' })).toHaveAttribute('href', 'https://files.example/m-1.jpg');
  });

  it('does not ask for a new link when the window is focused again: the page being read does not reload', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.pdf', expiresInSeconds: 300, mime: 'application/pdf' });
    mount('application/pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    await screen.findByTitle('The kept menu, as it was read');
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((r) => setTimeout(r, 20));
    spy.mockRestore();
    expect(mockUrl).toHaveBeenCalledTimes(1);
  });

  it('asks again when it is opened again after the link has expired, and not before', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.pdf', expiresInSeconds: 300, mime: 'application/pdf' });
    mount('application/pdf');
    const toggle = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    toggle('Show the kept menu with the lines');
    await screen.findByTitle('The kept menu, as it was read');
    toggle('Hide the kept menu');
    toggle('Show the kept menu with the lines');
    await new Promise((r) => setTimeout(r, 20));
    expect(mockUrl).toHaveBeenCalledTimes(1);
    toggle('Hide the kept menu');
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    toggle('Show the kept menu with the lines');
    await new Promise((r) => setTimeout(r, 50));
    spy.mockRestore();
    expect(mockUrl).toHaveBeenCalledTimes(2);
  });

  it('asks again once when the photo itself fails to load, not in a loop', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.jpg', expiresInSeconds: 300, mime: 'image/jpeg' });
    mount('image/jpeg');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    const img = await screen.findByAltText('The kept menu, as it was read');
    fireEvent.error(img);
    await waitFor(() => expect(mockUrl).toHaveBeenCalledTimes(2));
    fireEvent.error(await screen.findByAltText('The kept menu, as it was read'));
    await new Promise((r) => setTimeout(r, 20));
    expect(mockUrl).toHaveBeenCalledTimes(2);
  });

  it('says a sheet cannot be shown, in words, instead of an empty frame', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.csv', expiresInSeconds: 60, mime: 'text/csv' });
    mount('text/csv');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    expect(await screen.findByTestId('menu-source-unshown')).toHaveTextContent('a sheet cannot be shown here');
  });

  it('says why when the link could not be had, and asks again on a click', async () => {
    mockUrl.mockRejectedValueOnce({ response: { data: { message: 'The file is not there.' } } });
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.jpg', expiresInSeconds: 60, mime: 'image/jpeg' });
    mount('image/jpeg');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    expect(await screen.findByTestId('menu-source-error')).toHaveTextContent('The file is not there.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByAltText('The kept menu, as it was read')).toBeInTheDocument();
  });

  it('leaves at once, with no exit animation, when hidden', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.jpg', expiresInSeconds: 60, mime: 'image/jpeg' });
    mount('image/jpeg');
    fireEvent.click(screen.getByRole('button', { name: 'Show the kept menu with the lines' }));
    await screen.findByAltText('The kept menu, as it was read');
    fireEvent.click(screen.getByRole('button', { name: 'Hide the kept menu' }));
    expect(screen.queryByRole('region', { name: 'The kept menu' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show the kept menu with the lines' })).toHaveAttribute('aria-expanded', 'false'));
  });

  it('offers staff nothing, and asks for no link: it is an owner\'s or a manager\'s', () => {
    mount('image/jpeg', false);
    expect(screen.queryByTestId('menu-source-pane')).not.toBeInTheDocument();
    expect(mockUrl).not.toHaveBeenCalled();
  });
});

// r110 review R6: a page jump reloads the frame on the cached signed link, which lasts 300 s.
describe('MenuSourcePane -- a page jump on an old link (r110 review R6)', () => {
  function Paged() {
    const [page, setPage] = useState<number | null>(1);
    return (
      <>
        <button type="button" onClick={() => setPage(3)}>go to 3</button>
        <MenuSourcePane menuId="m-1" mime="application/pdf" open onToggle={() => {}} canManage page={page} />
      </>
    );
  }
  const mountPaged = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Paged />
      </QueryClientProvider>,
    );

  it('asks for a fresh link before a jump once the old one is past 240 s, and the frame uses the fresh one', async () => {
    mockUrl.mockResolvedValueOnce({ url: 'https://files.example/m-1.pdf?sig=old', expiresInSeconds: 300, mime: 'application/pdf' });
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.pdf?sig=new', expiresInSeconds: 300, mime: 'application/pdf' });
    const realNow = Date.now.bind(Date);
    mountPaged();
    expect(await screen.findByTitle('The kept menu, as it was read')).toHaveAttribute('src', 'https://files.example/m-1.pdf?sig=old#page=1');
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 301_000);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'go to 3' }));
      await waitFor(() =>
        expect(screen.getByTitle('The kept menu, as it was read')).toHaveAttribute('src', 'https://files.example/m-1.pdf?sig=new#page=3'),
      );
      expect(mockUrl).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('jumps at once, with no second link, while the link is young', async () => {
    mockUrl.mockResolvedValue({ url: 'https://files.example/m-1.pdf?sig=old', expiresInSeconds: 300, mime: 'application/pdf' });
    mountPaged();
    await screen.findByTitle('The kept menu, as it was read');
    fireEvent.click(screen.getByRole('button', { name: 'go to 3' }));
    await waitFor(() => expect(screen.getByTitle('The kept menu, as it was read')).toHaveAttribute('src', 'https://files.example/m-1.pdf?sig=old#page=3'));
    expect(mockUrl).toHaveBeenCalledTimes(1);
  });
});

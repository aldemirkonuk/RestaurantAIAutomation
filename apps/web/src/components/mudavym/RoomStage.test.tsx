/** How one room becomes the next: the address answers at once, the page is handed over, nothing is lost. */
import { lazy } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { RoomStage } from './RoomStage';
import { resetRoomSwap, roomSwap, swapDirection } from './roomSwap';

type Doc = { startViewTransition?: unknown };

function Shell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <nav aria-label="rail">
        <span data-testid="address">{pathname}</span>
        <Link to="/orders">Orders</Link>
        <Link to="/slow">Slow</Link>
        <Link to="/orders?tab=2">Second tab</Link>
        <button onClick={() => navigate(-1)}>Back</button>
      </nav>
      <RoomStage />
    </>
  );
}
function Page({ name }: { name: string }) {
  const { pathname, search } = useLocation();
  return (
    <div className="mudavym">
      <h1>{name}</h1>
      <p data-testid="own">{pathname + search}</p>
    </div>
  );
}
function mount(slow: Promise<unknown>) {
  const Slow = lazy(async () => {
    await slow;
    return { default: () => <Page name="Slow page" /> };
  });
  return render(
    <MemoryRouter initialEntries={['/vendors']}>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/vendors" element={<Page name="Vendors page" />} />
          <Route path="/orders" element={<Page name="Orders page" />} />
          <Route path="/slow" element={<Slow />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  resetRoomSwap();
  window.scrollTo = vi.fn() as never;
});
afterEach(() => {
  delete (document as unknown as Doc).startViewTransition;
  vi.useRealTimers();
});

describe('RoomStage', () => {
  it('changes the page and leaves the reader at its main', async () => {
    mount(Promise.resolve());
    await act(async () => void fireEvent.click(screen.getByText('Orders')));
    expect(screen.getByText('Orders page')).toBeTruthy();
    expect(screen.queryByText('Vendors page')).toBeNull();
    expect(document.activeElement?.tagName).toBe('MAIN');
    expect(roomSwap.holding).toBe(false);
  });

  it('a page not here yet: the address moves at once, the old page keeps its own address, then a skeleton', async () => {
    vi.useFakeTimers();
    let land = () => {};
    mount(new Promise<void>((r) => (land = r)));
    await act(async () => void fireEvent.click(screen.getByText('Slow')));
    expect(screen.getByTestId('address').textContent).toBe('/slow');
    expect(screen.getByTestId('own').textContent).toBe('/vendors');
    expect(screen.queryByTestId('room-skeleton')).toBeNull();
    await act(async () => void vi.advanceTimersByTime(200));
    expect(screen.getByTestId('room-skeleton')).toBeTruthy();
    await act(async () => {
      land();
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.getByText('Slow page')).toBeTruthy();
    expect(screen.queryByTestId('room-skeleton')).toBeNull();
  });

  it('a newer tap wins while a page is still coming', async () => {
    mount(new Promise(() => {}));
    await act(async () => void fireEvent.click(screen.getByText('Slow')));
    await act(async () => void fireEvent.click(screen.getByText('Orders')));
    expect(screen.getByText('Orders page')).toBeTruthy();
  });

  it('a query change passes straight through', async () => {
    mount(Promise.resolve());
    await act(async () => void fireEvent.click(screen.getByText('Orders')));
    await act(async () => void fireEvent.click(screen.getByText('Second tab')));
    expect(screen.getByTestId('own').textContent).toBe('/orders?tab=2');
  });

  it('crossfades only to a page already opened, and clears its marks when done', async () => {
    let finish = () => {};
    const start = vi.fn((update: () => void) => {
      update();
      return { finished: new Promise<void>((r) => (finish = r)), ready: Promise.resolve(), updateCallbackDone: Promise.resolve() };
    });
    (document as unknown as Doc).startViewTransition = start;
    mount(Promise.resolve());
    await act(async () => void fireEvent.click(screen.getByText('Slow')));
    expect(start).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(screen.getByText('Orders')));
    start.mockClear();
    await act(async () => void fireEvent.click(screen.getByText('Slow')));
    expect(start).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Slow page')).toBeTruthy();
    expect(document.documentElement.dataset.roomSwap).toBe('true');
    await act(async () => finish());
    expect(document.documentElement.dataset.roomSwap).toBeUndefined();
  });

  it('the new page comes from the side it lies on in the rail', () => {
    expect(swapDirection('/orders', '/vendors')).toBe(1);
    expect(swapDirection('/vendors', '/orders')).toBe(-1);
    expect(swapDirection('/vendors', '/vendors/x')).toBe(1);
    expect(swapDirection('/vendors/x', '/vendors')).toBe(-1);
  });
});

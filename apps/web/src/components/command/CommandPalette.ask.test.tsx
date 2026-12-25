/** The palette's "Ask" row: a typed sentence opens its page, or goes to the panel. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { CommandPalette } from './CommandPalette';
import { ASK_AI_OPEN_EVENT } from '../askai/events';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../services/api/client', () => ({ apiClient: api, getErrorMessage: String }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'owner', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'owner' }) }));
vi.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ success: vi.fn() }) }));
vi.mock('./paletteGoods', () => ({ usePaletteGoods: () => [] }));

Element.prototype.scrollIntoView = () => {};

function Where() {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
}
const type = (v: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value: v } });
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)));
const enter = () => fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });

beforeEach(() => {
  vi.useFakeTimers();
  api.get.mockResolvedValue({ data: {} });
  api.post.mockReset();
  render(
    <MemoryRouter initialEntries={['/inventory']}>
      <CommandPalette open onClose={() => {}} />
      <Where />
    </MemoryRouter>,
  );
});
afterEach(() => vi.useRealTimers());

describe('the Ask row', () => {
  it('a sentence the gateway knows is the first row, and Enter opens the page in that state', async () => {
    api.post.mockResolvedValue({ data: { kind: 'open', capability: 'view.reports', title: 'Reports', href: '/reports?days=7', said: 'Opened Reports: last 7 days.' } });
    type('reports for last week');
    await settle();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][1]).toMatchObject({ text: 'reports for last week', page: '/inventory' });
    enter();
    expect(screen.getByTestId('where')).toHaveTextContent('/reports?days=7');
  });

  it('anything else goes to the panel with the words in it', async () => {
    const heard = vi.fn();
    window.addEventListener(ASK_AI_OPEN_EVENT, heard);
    api.post.mockResolvedValue({ data: { kind: 'unknown' } });
    type('zorp blick quux');
    await settle();
    fireEvent.click(screen.getByText(/Ask Mudavym: “zorp blick quux”/));
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toEqual({ ask: 'zorp blick quux' });
    window.removeEventListener(ASK_AI_OPEN_EVENT, heard);
  });

  it('one word is a search first: the Ask row comes last', async () => {
    api.post.mockResolvedValue({ data: { kind: 'open', capability: 'view.orders', title: 'Orders', href: '/orders', said: 'Opened Orders.' } });
    type('orders');
    await settle();
    const rows = screen.getAllByRole('option');
    expect(rows[rows.length - 1]).toHaveAttribute('id', 'cmd-ask-routed');
  });

  it('a gateway that does not answer leaves the palette as it was', async () => {
    api.post.mockRejectedValue(new Error('down'));
    type('reports for last week');
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Ask Mudavym: “reports for last week”/)).toBeInTheDocument();
  });
});

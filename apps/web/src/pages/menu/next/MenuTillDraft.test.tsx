/**
 * r113 menu-g2: "Make a draft with these till prices". Ids only go out, the
 * button waits for a tick and for the answer, the plan opens for the new
 * draft, and every line copied as it was is said with its reason.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuTillDraft } from './MenuTillDraft';
import { tillPricesIntoDraft, type TillPriceDraft } from '../../../services/api/menus';

vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, tillPricesIntoDraft: vi.fn() };
});
vi.mock('./MenuPlan', () => ({
  MenuPlan: ({ menuId }: { menuId: string }) => <div data-testid="plan-for">{menuId}</div>,
}));

const MADE: TillPriceDraft = {
  menuId: 'draft-1',
  name: 'Till prices, 7 Dec 2026',
  lines: 3,
  copiedAt: '2026-12-07T09:00:00Z',
  timezone: 'Europe/Istanbul',
  changed: [{ menuItemId: 'a', name: 'Kuzu incik', field: 'bottle_price', from: 210, to: 220 }],
  skipped: [{ menuItemId: 'b', name: 'Barolo', why: "the till's price fits neither its glass nor its bottle; change it by hand" }],
};

function renderIt(picked: string[], onMade = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MenuTillDraft restaurantId="r1" menuId="m1" picked={picked} onMade={onMade} />
    </QueryClientProvider>,
  );
  return onMade;
}

beforeEach(() => vi.mocked(tillPricesIntoDraft).mockReset());

describe('MenuTillDraft', () => {
  it('waits for a tick: with nothing ticked the 44 px button does nothing', () => {
    renderIt([]);
    const go = screen.getByRole('button', { name: 'Make a draft with these till prices' });
    expect(go).toBeDisabled();
    expect(go.style.minHeight).toBe('44px');
  });

  it('sends ids only, opens the plan for the new draft, and says what it made and what it left', async () => {
    vi.mocked(tillPricesIntoDraft).mockResolvedValue(MADE);
    const onMade = renderIt(['a', 'b']);
    const go = screen.getByRole('button', { name: 'Make a draft with these till prices' });
    fireEvent.click(go);
    // Busy where it was pressed while the draft is made: a second click makes no second draft.
    expect(screen.getByTestId('menu-till-draft-go')).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(screen.getByTestId('menu-till-draft-go'));
    expect(tillPricesIntoDraft).toHaveBeenCalledTimes(1);
    // r114: the device's zone goes along, so a house with no zone gets a draft named on the page's clock.
    expect(tillPricesIntoDraft).toHaveBeenCalledWith('r1', { menuId: 'm1', lineIds: ['a', 'b'], deviceZone: new Intl.DateTimeFormat().resolvedOptions().timeZone });
    await waitFor(() => expect(screen.getByTestId('plan-for').textContent).toBe('draft-1'));
    const made = screen.getByTestId('menu-till-draft-made');
    expect(made).toHaveClass('mdv-settle');
    expect(made.textContent).toBe('Made the draft "Till prices, 7 Dec 2026": 1 line takes the till\'s price. No price has changed yet; the plan below shows what Make current would do.');
    expect(screen.getByTestId('menu-till-draft-skipped').textContent).toBe("Not changed: Barolo (the till's price fits neither its glass nor its bottle; change it by hand).");
    expect(onMade).toHaveBeenCalledTimes(1);
  });

  it('a refusal is said in the gateway words, with each line it could not change, and opens no plan', async () => {
    vi.mocked(tillPricesIntoDraft).mockRejectedValueOnce({
      response: { data: { message: "None of the chosen lines can take the till's price now, so no draft was made.", skipped: [{ menuItemId: 'b', name: 'Barolo', why: 'no longer differs: the till\'s price is one the menu prints' }] } },
    });
    renderIt(['b']);
    fireEvent.click(screen.getByRole('button', { name: 'Make a draft with these till prices' }));
    expect(await screen.findByTestId('menu-till-draft-refused')).toHaveTextContent("None of the chosen lines can take the till's price now");
    expect(screen.getByTestId('menu-till-draft-skipped')).toHaveTextContent('Barolo (no longer differs');
    expect(screen.queryByTestId('plan-for')).toBeNull();
  });
});

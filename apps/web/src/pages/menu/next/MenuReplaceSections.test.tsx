/**
 * r111 menu-g4 web: "Replace these sections of the current menu" under a kept
 * read. The boxes are the read's sections the current menu also has; the POST
 * carries only the ticked ones; a refusal is said in the gateway's words; the
 * made draft opens its plan.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MenuReplaceSections, choiceWords, foldSection, offersReplace, replaceChoices } from './MenuReplaceSections';
import { getMenu, replaceSections } from '../../../services/api/menus';
import { useAuthStore } from '../../../stores';

vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getMenu: vi.fn(), replaceSections: vi.fn() };
});
vi.mock('./MenuPlan', () => ({
  MenuPlan: ({ menuId }: { menuId: string }) => <div data-testid="plan-for">{menuId}</div>,
}));

const at = (category: string | null) => ({ category });
const current = [at('Kokteyller'), at('Kokteyller'), at('Şaraplar'), at('İçecekler'), at(null)];

function mount(readLines: Array<{ category: string | null }>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MenuReplaceSections readMenuId="read-1" readLines={readLines} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByTestId('menu-replace-cue'));
}

beforeEach(() => {
  useAuthStore.setState({ activeRestaurantId: 'house-1' } as never);
  vi.mocked(getMenu).mockReset().mockResolvedValue({ menuId: 'cur-1', name: 'Wine list', status: 'active', items: current } as never);
  vi.mocked(replaceSections).mockReset();
});

describe('sections are matched with the gateway fold', () => {
  it.each([
    ['KOKTEYLLER', 'kokteyller'],
    ['İÇECEKLER', 'icecekler'],
    ['Rakı', 'raki'],
    ['  Şarap   listesi ', 'sarap listesi'],
  ])('%s folds to %s', (raw, folded) => expect(foldSection(raw)).toBe(folded));

  it('folds a read section spelled differently into one choice, counted on both menus', () => {
    const { choices, unsectioned } = replaceChoices([at('KOKTEYLLER'), at('kokteyller'), at('Tatlılar'), at(null), at('  ')], current);
    expect(choices).toEqual([
      { section: 'KOKTEYLLER', readLines: 2, currentLines: 2 },
      { section: 'Tatlılar', readLines: 1, currentLines: 0 },
    ]);
    expect(unsectioned).toBe(2);
  });

  it('an untick of a shared section says both sets stay', () => {
    const c = { section: 'Kokteyller', readLines: 3, currentLines: 2 };
    expect(choiceWords(c, true)).toBe("Kokteyller: the current 2 lines are replaced by this read's 3 lines.");
    expect(choiceWords(c, false)).toBe("Kokteyller: kept twice, the current 2 lines and this read's 3 lines.");
  });
});

describe('the fold is offered only under a kept read, to a manager, while a current menu exists', () => {
  const base = { canManage: true, currentMenuId: 'cur-1', isCurrent: false, reviewing: false, planning: false, lines: 3 };
  it('is offered in the plain case', () => expect(offersReplace(base)).toBe(true));
  it.each([
    ['staff', { canManage: false }],
    ['no current menu', { currentMenuId: null }],
    ['current menu not known', { currentMenuId: undefined }],
    ['the read is current', { isCurrent: true }],
    ['still in review', { reviewing: true }],
    ['the plan is open', { planning: true }],
    ['an empty read', { lines: 0 }],
  ])('is not offered: %s', (_why, over) => expect(offersReplace({ ...base, ...over })).toBe(false));
});

describe('the fold', () => {
  it('lists each shared section once, pre-ticked; a new section and unsectioned lines have no box', async () => {
    mount([at('Kokteyller'), at('KOKTEYLLER'), at('Tatlılar'), at(null)]);
    const boxes = await screen.findAllByTestId('menu-replace-section');
    expect(boxes).toHaveLength(1);
    expect((boxes[0] as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId('menu-replace-new').textContent).toBe('Tatlılar: new section, added (1 line).');
    expect(screen.getByTestId('menu-replace-unsectioned').textContent).toBe('1 line of this read with no section, added.');
  });

  it('posts only the ticked sections, in the read spelling, and opens the new draft plan', async () => {
    vi.mocked(replaceSections).mockResolvedValue({ menuId: 'draft-7', name: 'Wine list, Kokteyller replaced', lines: 4, replaced: ['Kokteyller'] });
    mount([at('Kokteyller'), at('İçecekler'), at('Tatlılar')]);
    const boxes = await screen.findAllByTestId('menu-replace-section');
    expect(boxes).toHaveLength(2);
    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByTestId('menu-replace-go'));
    await waitFor(() => expect(replaceSections).toHaveBeenCalledWith('read-1', ['Kokteyller']));
    expect(await screen.findByTestId('plan-for')).toHaveTextContent('draft-7');
    expect(screen.getByTestId('menu-replace-said').textContent).toContain('Made the draft "Wine list, Kokteyller replaced" with 4 lines.');
  });

  it('cannot be sent with nothing ticked', async () => {
    mount([at('Kokteyller')]);
    fireEvent.click(await screen.findByTestId('menu-replace-section'));
    const go = screen.getByTestId('menu-replace-go') as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(go);
    expect(replaceSections).not.toHaveBeenCalled();
  });

  it('says a 409 in the gateway words', async () => {
    const said = 'There is no current menu, so there is nothing to replace. Make this read current instead. Nothing was made.';
    vi.mocked(replaceSections).mockRejectedValueOnce({ response: { status: 409, data: { message: said } } });
    mount([at('Kokteyller')]);
    await screen.findByTestId('menu-replace-section');
    fireEvent.click(screen.getByTestId('menu-replace-go'));
    expect(await screen.findByTestId('menu-replace-refused')).toHaveTextContent(said);
    expect(screen.queryByTestId('plan-for')).toBeNull();
  });

  it('offers no send when no read section is on the current menu', async () => {
    mount([at('Tatlılar')]);
    expect(await screen.findByTestId('menu-replace-none')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-replace-go')).toBeNull();
  });
});

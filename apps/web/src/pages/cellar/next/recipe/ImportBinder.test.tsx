/** r111 drinks-g4: an owner or manager imports a whole spec binder; staff are not offered it. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImportBinder from './ImportBinder';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock('../../../../services/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../../services/api/client')>()),
  apiClient: { get: h.get, put: h.put, post: h.post, patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: 'owner', user: { role: 'owner' } }) }));

const GIN = { id: 'i-gin', name: 'House gin', kind: 'spirit', uom: 'bottle', bottleSizeMl: 700 };
const BINDER = ['Negroni\n30 ml gin\n30 ml Campari\nGlass: Rocks\nPrice: 14', 'Bitter Sour\n45 ml Campari\n25 ml lemon juice', 'Gimlet\n50 ml gin', 'Martini\n60 ml gin'].join('\n\n');

let made = 0;
function mount(manages = true, onList: string[] = ['Martini']) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ImportBinder manages={manages} onList={onList} listComplete />
    </QueryClientProvider>,
  );
}
const createdNames = () => h.post.mock.calls.filter(([u]) => u === `/cocktails/${RID}`).map(([, b]) => b.name);

async function readAll() {
  fireEvent.click(screen.getByTestId('binder-open'));
  fireEvent.change(screen.getByLabelText('The spec binder'), { target: { value: BINDER } });
  await act(async () => fireEvent.click(screen.getByTestId('binder-read')));
  await waitFor(() => expect(screen.getByTestId('binder-create')).not.toBeDisabled());
}

beforeEach(() => {
  made = 0;
  h.put.mockReset().mockResolvedValue({ data: { versionId: 'v1', version: 1 } });
  h.post.mockReset().mockImplementation(async (url: string, body: { labels?: string[] }) => {
    if (url.endsWith('/shelf/match')) return { data: (body.labels ?? []).map((label) => ({ label, item: label === 'gin' ? GIN : null, sameName: 0 })) };
    made += 1;
    return { data: { id: `c${made}` } };
  });
});

describe('import a spec binder', () => {
  it('staff are not offered it', () => {
    mount(false);
    expect(screen.queryByTestId('binder-open')).toBeNull();
  });

  it('reads every drink, leaves out and names one already on the list, flags unlinked counted rows, reads no price', async () => {
    mount();
    await readAll();
    expect(screen.getAllByTestId('binder-drink').map((d) => d.querySelector('strong')!.textContent)).toEqual(['Negroni', 'Bitter Sour', 'Gimlet']);
    expect(screen.getByTestId('binder-taken')).toHaveTextContent('Already on the list, so left out and not changed: Martini.');
    const rows = screen.getAllByTestId('binder-row');
    expect(rows[0]).toHaveTextContent('30 ml gin · linked to House gin');
    expect(rows[0]).toHaveAttribute('data-warn', 'false');
    expect(rows[1]).toHaveTextContent('Campari · no shelf good yet');
    expect(rows[1]).toHaveAttribute('data-warn', 'true');
    expect(screen.getByTestId('binder-create')).toHaveTextContent('Create these 3 drinks');
    // One shelf match for the binder's distinct counted labels.
    expect(h.post.mock.calls.filter(([u]) => u.endsWith('/shelf/match'))).toHaveLength(1);
  });

  it('makes each drink one at a time: POST the drink, then PUT its recipe with the links; no price is sent', async () => {
    mount();
    await readAll();
    fireEvent.click(screen.getAllByRole('checkbox')[2]);
    await act(async () => fireEvent.click(screen.getByTestId('binder-create')));
    await waitFor(() => expect(screen.getByTestId('binder-said')).toBeInTheDocument());
    expect(createdNames()).toEqual(['Negroni', 'Bitter Sour']);
    expect(h.post.mock.calls.find(([u, b]) => u === `/cocktails/${RID}` && b.name === 'Negroni')![1]).toEqual({ name: 'Negroni', glass: 'Rocks' });
    expect(h.put.mock.calls.map(([u]) => u)).toEqual([`/recipes/${RID}/cocktails/c1`, `/recipes/${RID}/cocktails/c2`]);
    const negroni = h.put.mock.calls[0][1];
    expect(negroni).toMatchObject({ expectedVersionId: null, yieldServes: 1 });
    expect(negroni.lines).toEqual([
      { role: 'stocked', inventoryId: 'i-gin', label: 'gin', qty: 30, unit: 'ml' },
      { role: 'stocked', inventoryId: null, label: 'Campari', qty: 30, unit: 'ml' },
    ]);
    expect(JSON.stringify([...h.post.mock.calls, ...h.put.mock.calls])).not.toMatch(/price/i);
    expect(screen.getByTestId('binder-said')).toHaveTextContent(
      '2 drinks made. Prices are set on each drink. 3 counted lines have no shelf good yet; they wait in Lines not linked to your shelf.',
    );
  });

  it('stops at the first failure, says how far it got, and Try the rest goes on from there', async () => {
    mount();
    await readAll();
    h.post.mockImplementation(async (_url: string, body: { name: string }) => {
      if (body.name === 'Bitter Sour' && made === 1) throw new Error('500');
      made += 1;
      return { data: { id: `c${made}` } };
    });
    await act(async () => fireEvent.click(screen.getByTestId('binder-create')));
    await waitFor(() => expect(screen.getByTestId('binder-said')).toHaveTextContent('1 of 3 made; Bitter Sour and the rest were not.'));
    expect(createdNames()).toEqual(['Negroni', 'Bitter Sour']);
    expect(screen.getByTestId('binder-create')).toHaveTextContent('Try the rest');
    made = 2;
    await act(async () => fireEvent.click(screen.getByTestId('binder-create')));
    await waitFor(() => expect(screen.getByTestId('binder-said')).toHaveTextContent('3 drinks made.'));
    expect(createdNames()).toEqual(['Negroni', 'Bitter Sour', 'Bitter Sour', 'Gimlet']);
  });

  it('a drink made whose recipe did not save is named, and Try the rest saves only its recipe', async () => {
    mount();
    await readAll();
    h.put.mockReset();
    h.put.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(new Error('409')).mockResolvedValue({ data: {} });
    await act(async () => fireEvent.click(screen.getByTestId('binder-create')));
    await waitFor(() =>
      expect(screen.getByTestId('binder-said')).toHaveTextContent(
        '1 of 3 made; Bitter Sour and the rest were not. Bitter Sour is on the list with no recipe yet; it shows under no recipe.',
      ),
    );
    await act(async () => fireEvent.click(screen.getByTestId('binder-create')));
    await waitFor(() => expect(screen.getByTestId('binder-said')).toHaveTextContent('3 drinks made.'));
    expect(createdNames()).toEqual(['Negroni', 'Bitter Sour', 'Gimlet']);
    expect(h.put.mock.calls.map(([u]) => u)).toEqual([1, 2, 2, 3].map((n) => `/recipes/${RID}/cocktails/c${n}`));
  });
});

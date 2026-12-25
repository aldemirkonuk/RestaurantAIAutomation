import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { receivingApi } from '../../../services/api/receiving';
import { DoorWorklist, ageWords, doorLineWords, doorRowText } from './DoorWorklist';
import type { UnverifiedDelivery } from '../../../services/api/receiving';

const row = (o: Partial<UnverifiedDelivery> = {}): UnverifiedDelivery => ({
  orderId: 'o1',
  orderNumber: 'PO-1',
  providerId: 'p1',
  providerName: 'Acme Wines',
  countedQtyBottles: 12,
  countedAt: '',
  ageHours: 3,
  severity: 'fresh',
  ...o,
});
beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* ignored */
  }
});

const draw = (items: UnverifiedDelivery[] | null, failed = false) =>
  render(<DoorWorklist items={items} failed={failed} noRestaurant={false} />);

const line = () => screen.getByRole('button', { name: /^At the door/ });
const show = () => fireEvent.click(line());

describe('door worklist rows (r110 invoices-g2)', () => {
  it('says the age in words: today, N days late, overdue', () => {
    expect(ageWords({ severity: 'fresh', ageHours: 11 })).toBe('today');
    expect(ageWords({ severity: 'stale', ageHours: 13 })).toBe('1 day late');
    expect(ageWords({ severity: 'stale', ageHours: 47 })).toBe('1 day late');
    expect(ageWords({ severity: 'stale', ageHours: 50 })).toBe('2 days late');
    expect(ageWords({ severity: 'overdue', ageHours: 300 })).toBe('overdue');
  });

  it('names the vendor, or says why it cannot', () => {
    expect(doorRowText(row())).toBe('PO-1 · 12 counted · today');
    draw([
      row(),
      row({ orderId: 'o2', providerName: null }),
      row({ orderId: 'o3', providerId: null, providerName: null, orderNumber: null }),
    ]);
    show();
    expect(screen.getAllByTestId('door-row').map((r) => r.querySelector('strong')?.textContent)).toEqual([
      'Acme Wines',
      'a vendor that could not be read',
      'no vendor on the order',
    ]);
    expect(screen.getByText('an order with no number · 12 counted · today')).toBeTruthy();
  });

  it('shows three rows, then "and N more", once Show is pressed', () => {
    draw([1, 2, 3, 4, 5].map((i) => row({ orderId: `o${i}`, orderNumber: `PO-${i}` })));
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    show();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('and 2 more')).toBeTruthy();
    expect(screen.queryByText(/PO-4/)).toBeNull();
    expect(line().getAttribute('aria-expanded')).toBe('true');
  });

  it('three rows have no "more" line', () => {
    draw([1, 2, 3].map((i) => row({ orderId: `o${i}` })));
    show();
    expect(screen.queryByText(/more$/)).toBeNull();
  });

  it('the line says the state in words: reading, unknown, caught up, or how many and how late', () => {
    expect(doorLineWords(null, false)).toBe('Reading…');
    expect(doorLineWords(null, true)).toBe('Unknown, the list did not answer');
    expect(doorLineWords([], false)).toBe('Every count has its paper');
    expect(
      doorLineWords([row({ ageHours: 3 }), row({ orderId: 'o2', severity: 'stale', ageHours: 100 })], false),
    ).toBe('2 with no paper · oldest 4 days late');
  });

  // The first-visit shift (walk F9): one line from first paint to answer, no rows until it is pressed.
  it('is one line in every state, before and after the read answers', () => {
    const items = [1, 2, 3, 4].map((i) => row({ orderId: `o${i}`, papers: 0 }));
    const r = draw(null);
    const one = () => {
      const strip = r.getByTestId('door-strip');
      expect(strip.children).toHaveLength(1);
      expect(strip.firstElementChild?.className).toContain('bk-row');
    };
    one();
    for (const next of [items, [] as UnverifiedDelivery[]]) {
      r.rerender(<DoorWorklist items={next} failed={false} noRestaurant={false} />);
      one();
    }
    r.rerender(<DoorWorklist items={null} failed noRestaurant={false} />);
    one();
  });

  const five = () => [1, 2, 3, 4, 5].map((i) => row({ orderId: `o${i}`, orderNumber: `PO-${i}` }));
  it('collapse is instant: Hide removes the rows with no exit', () => {
    draw(five());
    show();
    fireEvent.click(line());
    expect(screen.queryAllByTestId('door-row')).toHaveLength(0);
  });

  it('a viewer who once left the strip open still gets one fixed line: the rows never mount when the list answers', () => {
    // The key an earlier build wrote; nothing reads it now.
    window.localStorage.setItem('receipts.doorWorklist.open', '1');
    const { rerender } = render(<DoorWorklist items={null} failed={false} noRestaurant={false} />);
    const strip = screen.getByTestId('door-strip');
    rerender(<DoorWorklist items={five()} failed={false} noRestaurant={false} />);
    expect(screen.queryAllByTestId('door-row')).toHaveLength(0);
    expect(screen.queryByText(/and \d+ more/)).toBeNull();
    expect(strip.children).toHaveLength(1);
    expect(line().getAttribute('aria-expanded')).toBe('false');
  });

  it('pressing Show and Hide stores nothing, so a blocked store costs nothing either', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    draw(five());
    show();
    expect(screen.getAllByTestId('door-row')).toHaveLength(3);
    fireEvent.click(line());
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
  });
});

describe('door worklist actions (r111 invoices-g2)', () => {
  const act = (items: UnverifiedDelivery[], canWrite: boolean, onChanged = vi.fn()) => {
    const r = render(<DoorWorklist items={items} failed={false} noRestaurant={false} canWrite={canWrite} onChanged={onChanged} />);
    show();
    return r;
  };

  it('staff may attach a paper but is never offered the letter', () => {
    act([row({ papers: 0 })], false);
    expect(screen.getByRole('button', { name: 'Attach a paper' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask for the invoice' })).toBeNull();
  });

  it('an owner or manager is offered both on a row with no paper, neither on a row with one', () => {
    act([row({ orderId: 'a', papers: 0 }), row({ orderId: 'b', orderNumber: 'PO-2', papers: 1 })], true);
    expect(screen.getAllByRole('button', { name: 'Attach a paper' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Ask for the invoice' })).toHaveLength(1);
    expect(screen.getByText(/PO-2 · 12 counted · today · a paper is in, not checked yet/)).toBeTruthy();
  });

  it('papers that could not be read offer no ask: the house may already hold the paper', () => {
    act([row({ papers: null })], true);
    expect(screen.queryByRole('button', { name: 'Ask for the invoice' })).toBeNull();
  });

  /** What the live regions say now; an empty one says nothing. */
  const said = () => screen.getAllByRole('status').map((el) => el.textContent).filter(Boolean);

  it('asking drafts through the invoice-request route only and says it was not sent', async () => {
    const ask = vi.spyOn(receivingApi, 'askForInvoice').mockResolvedValue({ state: 'drafted', id: 'c1', to: 'a@b.c', says: 'Drafted to a@b.c, not sent.' });
    const upload = vi.spyOn(receivingApi, 'uploadDocument');
    act([row({ papers: 0 })], true);
    fireEvent.click(screen.getByRole('button', { name: 'Ask for the invoice' }));
    await waitFor(() => expect(said()).toEqual(['Drafted to a@b.c, not sent.']));
    expect(ask).toHaveBeenCalledWith('o1');
    expect(upload).not.toHaveBeenCalled();
    ask.mockRestore();
    upload.mockRestore();
  });

  it('attaching files the paper against this order and re-reads the list', async () => {
    const upload = vi.spyOn(receivingApi, 'uploadDocument').mockResolvedValue({ documentId: 'd1', duplicate: false } as never);
    const onChanged = vi.fn();
    act([row({ papers: 0 })], false, onChanged);
    const input = screen.getByTestId('door-attach-input-o1') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['%PDF'], 'inv.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(said()).toEqual(['Attached', expect.stringMatching(/^Attached to this order/)]));
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'o1', filename: 'inv.pdf', source: 'upload' }));
    expect(onChanged).toHaveBeenCalledTimes(1);
    upload.mockRestore();
  });

  it('a refused ask says so in words and drafts nothing', async () => {
    const ask = vi.spyOn(receivingApi, 'askForInvoice').mockRejectedValue({ response: { data: { message: 'Only an owner or a manager writes to a vendor. Nothing was drafted.' } } });
    act([row({ papers: 0 })], true);
    fireEvent.click(screen.getByRole('button', { name: 'Ask for the invoice' }));
    await waitFor(() => expect(said()).toEqual(['Nothing was drafted: Only an owner or a manager writes to a vendor. Nothing was drafted.']));
    ask.mockRestore();
  });

  it('a paper already in the house is never ticked as attached', async () => {
    const upload = vi.spyOn(receivingApi, 'uploadDocument').mockResolvedValue({ documentId: 'd1', duplicate: true } as never);
    act([row({ papers: 0 })], false);
    const input = screen.getByTestId('door-attach-input-o1') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['%PDF'], 'inv.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(said()).toEqual([expect.stringMatching(/^This paper was already in the house/)]));
    expect(screen.getByRole('button', { name: 'Attach a paper' })).toHaveAttribute('data-state', 'idle');
    upload.mockRestore();
  });
});

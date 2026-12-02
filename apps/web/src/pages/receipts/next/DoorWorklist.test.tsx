import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { receivingApi } from '../../../services/api/receiving';
import { DoorWorklist, ageWords, doorRowText } from './DoorWorklist';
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
const draw = (items: UnverifiedDelivery[] | null, failed = false) =>
  render(<DoorWorklist items={items} failed={failed} noRestaurant={false} sans="x" mono="y" />);

describe('door worklist rows (r110 invoices-g2)', () => {
  beforeEach(() => {
    try {
      window.localStorage.clear();
    } catch {
      /* none */
    }
  });

  it('says the age in words: today, N days late, overdue', () => {
    expect(ageWords({ severity: 'fresh', ageHours: 11 })).toBe('today');
    expect(ageWords({ severity: 'stale', ageHours: 13 })).toBe('1 day late');
    expect(ageWords({ severity: 'stale', ageHours: 47 })).toBe('1 day late');
    expect(ageWords({ severity: 'stale', ageHours: 50 })).toBe('2 days late');
    expect(ageWords({ severity: 'overdue', ageHours: 300 })).toBe('overdue');
  });

  it('names the vendor, or says why it cannot', () => {
    expect(doorRowText(row())).toBe('Acme Wines · PO-1 · 12 counted · today');
    expect(doorRowText(row({ providerName: null }))).toBe(
      'a vendor that could not be read · PO-1 · 12 counted · today',
    );
    expect(doorRowText(row({ providerId: null, providerName: null, orderNumber: null }))).toBe(
      'no vendor on the order · an order with no number · 12 counted · today',
    );
  });

  it('shows three rows, then "and N more"', () => {
    draw([1, 2, 3, 4, 5].map((i) => row({ orderId: `o${i}`, orderNumber: `PO-${i}` })));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('and 2 more')).toBeTruthy();
    expect(screen.queryByText(/PO-4/)).toBeNull();
  });

  it('three rows have no "more" line', () => {
    draw([1, 2, 3].map((i) => row({ orderId: `o${i}` })));
    expect(screen.queryByText(/more$/)).toBeNull();
  });

  it('a pending read draws no words and reserves the last measured height', () => {
    window.localStorage.setItem('receipts.doorWorklist.height', '132');
    const { container } = draw(null);
    expect(container.textContent).toBe('');
    expect(screen.getByTestId('door-reserve').style.height).toBe('132px');
  });

  it('a pending read with nothing measured draws nothing at all', () => {
    const { container } = draw(null);
    expect(container.innerHTML).toBe('');
  });

  it('only a failed read says unknown', () => {
    draw(null, true);
    expect(screen.getByText(/Deliveries counted at the door: unknown/)).toBeTruthy();
  });

  it('an answered empty list writes 0, so the next visit reserves nothing', () => {
    window.localStorage.setItem('receipts.doorWorklist.height', '132');
    draw([]);
    expect(window.localStorage.getItem('receipts.doorWorklist.height')).toBe('0');
  });
});

describe('door worklist actions (r111 invoices-g2)', () => {
  const act = (items: UnverifiedDelivery[], canWrite: boolean, onChanged = vi.fn()) =>
    render(<DoorWorklist items={items} failed={false} noRestaurant={false} canWrite={canWrite} onChanged={onChanged} sans="x" mono="y" />);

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

  it('asking drafts through the invoice-request route only and says it was not sent', async () => {
    const ask = vi.spyOn(receivingApi, 'askForInvoice').mockResolvedValue({ state: 'drafted', id: 'c1', to: 'a@b.c', says: 'Drafted to a@b.c, not sent.' });
    const upload = vi.spyOn(receivingApi, 'uploadDocument');
    act([row({ papers: 0 })], true);
    fireEvent.click(screen.getByRole('button', { name: 'Ask for the invoice' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Drafted to a@b.c, not sent.'));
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
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Attached to this order/));
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'o1', filename: 'inv.pdf', source: 'upload' }));
    expect(onChanged).toHaveBeenCalledTimes(1);
    upload.mockRestore();
  });

  it('a refused ask says so in words and drafts nothing', async () => {
    const ask = vi.spyOn(receivingApi, 'askForInvoice').mockRejectedValue({ response: { data: { message: 'Only an owner or a manager writes to a vendor. Nothing was drafted.' } } });
    act([row({ papers: 0 })], true);
    fireEvent.click(screen.getByRole('button', { name: 'Ask for the invoice' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Nothing was drafted: Only an owner or a manager writes to a vendor. Nothing was drafted.'));
    ask.mockRestore();
  });
});

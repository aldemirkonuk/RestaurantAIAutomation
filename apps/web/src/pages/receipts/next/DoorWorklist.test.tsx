import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { receivingApi } from '../../../services/api/receiving';
import { DOOR_ROW_PX, DoorWorklist, ageWords, doorLineWords, doorRowText } from './DoorWorklist';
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
afterEach(() => vi.unstubAllGlobals());

const draw = (items: UnverifiedDelivery[] | null, failed = false) =>
  render(<DoorWorklist items={items} failed={failed} noRestaurant={false} sans="x" mono="y" />);

describe('door worklist rows (r110 invoices-g2)', () => {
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

  const show = () => fireEvent.click(screen.getByRole('button', { name: 'Show' }));

  it('shows three rows, then "and N more", once Show is pressed', () => {
    draw([1, 2, 3, 4, 5].map((i) => row({ orderId: `o${i}`, orderNumber: `PO-${i}` })));
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    show();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('and 2 more')).toBeTruthy();
    expect(screen.queryByText(/PO-4/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Hide' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('three rows have no "more" line', () => {
    draw([1, 2, 3].map((i) => row({ orderId: `o${i}` })));
    show();
    expect(screen.queryByText(/more$/)).toBeNull();
  });

  it('the line says the state in words: reading, unknown, caught up, or how many and how late', () => {
    expect(doorLineWords(null, false)).toBe('At the door: reading…');
    expect(doorLineWords(null, true)).toBe('At the door: unknown, the list did not answer');
    expect(doorLineWords([], false)).toBe('At the door: every count has its paper');
    expect(
      doorLineWords([row({ ageHours: 3 }), row({ orderId: 'o2', severity: 'stale', ageHours: 100 })], false),
    ).toBe('At the door: 2 with no paper · oldest 4 days late');
  });

  /*
   * THE FIRST-VISIT SHIFT (walk F9). The strip is the same one fixed 44 px line
   * from first paint to answer, in every state, with no rows until Show: so the
   * list landing cannot move the queue below. The 1440/375 CLS cells in a real
   * browser are not run here (no local stack this round); this pins the cause.
   */
  it('is the same fixed 44 px line, and the same node, before and after the read answers', () => {
    const items = [1, 2, 3, 4].map((i) => row({ orderId: `o${i}`, papers: 0 }));
    const strip = (rr: ReturnType<typeof draw>) => rr.getByTestId('door-line');
    const r = draw(null);
    const before = strip(r);
    expect(before.style.height).toBe(`${DOOR_ROW_PX}px`);
    for (const next of [items, [] as UnverifiedDelivery[]]) {
      r.rerender(<DoorWorklist items={next} failed={false} noRestaurant={false} sans="x" mono="y" />);
      expect(strip(r)).toBe(before);
      expect(before.style.height).toBe(`${DOOR_ROW_PX}px`);
      expect(r.getByTestId('door-strip').children).toHaveLength(1);
    }
    r.rerender(<DoorWorklist items={null} failed noRestaurant={false} sans="x" mono="y" />);
    expect(strip(r)).toBe(before);
    expect(r.getByTestId('door-strip').children).toHaveLength(1);
  });

  it('the line never wraps: one row of text, cut with an ellipsis, full words in its title', () => {
    draw([row()]);
    const words = screen.getByTitle('At the door: 1 with no paper · oldest today');
    expect(words.style.whiteSpace).toBe('nowrap');
    expect(words.style.textOverflow).toBe('ellipsis');
  });

  const five = () => [1, 2, 3, 4, 5].map((i) => row({ orderId: `o${i}`, orderNumber: `PO-${i}` }));
  const reducedMotion = (on: boolean) =>
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: on && /reduced-motion/.test(q),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it('the shown rows enter -4 to 0 px and 0 to 1 opacity over 180 ms, 30 ms apart, on the house curve', () => {
    reducedMotion(false);
    draw(five());
    show();
    const rows = screen.getAllByTestId('door-row');
    expect(rows).toHaveLength(3);
    rows.forEach((r, i) => {
      expect(r.style.animation).toContain('door-row-in 180ms cubic-bezier(0.16, 1, 0.3, 1)');
      expect(r.style.animation).toContain(`${i * 30}ms both`);
    });
    expect(document.body.innerHTML).toMatch(/translateY\(-4px\); opacity: 0/);
    vi.unstubAllGlobals();
  });

  it('the chevron turns 0 to 180 degrees over 180 ms', () => {
    reducedMotion(false);
    draw(five());
    const chev = screen.getByTestId('door-chevron') as unknown as SVGElement;
    expect(chev.style.transform).toBe('rotate(0deg)');
    expect(chev.style.transition).toContain('transform 180ms');
    show();
    expect((screen.getByTestId('door-chevron') as unknown as SVGElement).style.transform).toBe('rotate(180deg)');
    vi.unstubAllGlobals();
  });

  it('under reduced motion nothing animates or transitions, opacity included', () => {
    reducedMotion(true);
    draw(five());
    show();
    const s = screen.getByTestId('door-strip');
    for (const el of [s, ...Array.from(s.querySelectorAll<HTMLElement>('*'))]) {
      expect(['', 'none']).toContain(el.style.transition);
      expect(['', 'none']).toContain(el.style.animation);
    }
    vi.unstubAllGlobals();
  });

  it('collapse is instant: Hide removes the rows with no exit', () => {
    draw(five());
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryAllByTestId('door-row')).toHaveLength(0);
  });

  it('a viewer who once left the strip open still gets one fixed line: the rows never mount when the list answers', () => {
    // The key an earlier build wrote; nothing reads it now.
    window.localStorage.setItem('receipts.doorWorklist.open', '1');
    const { rerender } = render(<DoorWorklist items={null} failed={false} noRestaurant={false} sans="x" mono="y" />);
    const strip = screen.getByTestId('door-strip');
    const line = screen.getByTestId('door-line');
    expect(line.style.height).toBe(`${DOOR_ROW_PX}px`);
    const before = strip.getBoundingClientRect().height;
    const childrenBefore = strip.children.length;
    rerender(<DoorWorklist items={five()} failed={false} noRestaurant={false} sans="x" mono="y" />);
    expect(screen.queryAllByTestId('door-row')).toHaveLength(0);
    expect(screen.queryByText(/and \d+ more/)).toBeNull();
    expect(strip.children.length).toBe(childrenBefore);
    expect(strip.getBoundingClientRect().height).toBe(before);
    expect(screen.getByRole('button', { name: 'Show' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('pressing Show and Hide stores nothing, so a blocked store costs nothing either', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    draw(five());
    show();
    expect(screen.getAllByTestId('door-row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
  });
});

describe('door worklist actions (r111 invoices-g2)', () => {
  const act = (items: UnverifiedDelivery[], canWrite: boolean, onChanged = vi.fn()) => {
    const r = render(<DoorWorklist items={items} failed={false} noRestaurant={false} canWrite={canWrite} onChanged={onChanged} sans="x" mono="y" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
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

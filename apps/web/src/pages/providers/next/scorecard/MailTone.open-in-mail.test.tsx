/**
 * r111 mail-gap g6: the vendor sheet's "How their mail reads" leads into Mail. "Open in Mail" goes to
 * the vendor's own page there (`/communications?tab=mail&with=vendor:<id>`), beside "All their mail".
 * The old comment said /communications takes no vendor filter, so a link there would only look like it
 * worked; Mail has opened a person by `with=` since r107, so that sentence is gone. The role line is
 * unchanged (this section is the owner's and manager's; TwinSheet decides), and no state without mail
 * offers a link to nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { card } from './scorecard-fixtures';
import type { MailMessage, MailToneSection } from './scorecard-types';
import source from './MailTone.tsx?raw';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../../services/api/client', () => ({
  apiClient: api,
  getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'unknown error'),
}));
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'house-1' }),
}));

import { MailTone } from './MailTone';

const msg = (i: number): MailMessage => ({
  id: `m${i}`,
  at: `2026-09-${String(20 - i).padStart(2, '0')}T10:00:00Z`,
  subject: `Re: PO-${2290 - i}`,
  word: 'plain',
  notAssessed: null,
  quote: `Confirmed for Monday, message ${i}.`,
  quoteMissing: null,
  readBy: 'inbound_model',
});
const section = (over: Partial<MailToneSection> = {}): MailToneSection => ({
  providerId: 'p1',
  window: { days: 90, from: '2026-06-22T12:00:00Z', to: '2026-09-20T12:00:00Z', priorFrom: '2026-03-24T12:00:00Z' },
  state: 'answered',
  jev: 'off',
  standing: '90 d · 9 messages · a model read 7 · no person has checked one · in no figure above',
  messages: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(msg),
  shown: 6,
  beyondCap: 0,
  comparison: null,
  note: 'Each word is one message’s reading.',
  reason: null,
  ...over,
});

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
function renderWith(answer: MailToneSection | Error, providerId = 'p1') {
  api.get.mockImplementation((url: string) => {
    if (url.endsWith('/mail')) return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ data: answer });
    return Promise.resolve({ data: card() });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/providers']}>
      <QueryClientProvider client={client}>
        <MailTone providerId={providerId} />
        <Where />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  api.get.mockReset();
});

describe('Open in Mail', () => {
  it('leads to this vendor\'s own page in Mail, beside "All their mail"', async () => {
    renderWith(section(), '3f2a9c1e-0000-4000-8000-00000000abcd');
    const link = await screen.findByTestId('mail-open-in-mail');
    expect(link.textContent).toBe('Open in Mail ›');
    expect(link.getAttribute('href')).toBe('/communications?tab=mail&with=vendor%3A3f2a9c1e-0000-4000-8000-00000000abcd');
    const all = screen.getByRole('button', { name: 'All their mail (9) ›' });
    expect(all.parentElement).toBe(link.parentElement);
  });

  it('is there when all the mail already shows, with no "All their mail" act', async () => {
    renderWith(section({ messages: [1, 2].map(msg), shown: 6 }));
    expect(await screen.findByTestId('mail-open-in-mail')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /All their mail/ })).toBeNull();
  });

  it('goes there when pressed', async () => {
    renderWith(section());
    fireEvent.click(await screen.findByTestId('mail-open-in-mail'));
    expect(screen.getByTestId('where').textContent).toBe('/communications?tab=mail&with=vendor%3Ap1');
  });

  it('is not drawn where there is no mail to open, or the read failed', async () => {
    renderWith(section({ state: 'no_mail', messages: [], note: 'No mail from this vendor in 90 d.' }));
    await screen.findByTestId('mail-note');
    expect(screen.queryByTestId('mail-open-in-mail')).toBeNull();
  });

  it('is not drawn when the read failed', async () => {
    renderWith(new Error('boom'));
    await screen.findByRole('alert');
    expect(screen.queryByTestId('mail-open-in-mail')).toBeNull();
  });

  it('no longer says /communications takes no vendor filter', () => {
    expect(source).not.toMatch(/takes no vendor filter/);
    expect(source).toMatch(/Open in Mail/);
  });
});

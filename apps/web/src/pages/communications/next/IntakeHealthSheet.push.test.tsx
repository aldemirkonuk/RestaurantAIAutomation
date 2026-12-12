/**
 * The mailbox door's cadence with Gmail push (mail-r115-7 3/3). Only a pushed,
 * watched mailbox says letters are read as they arrive; every other state keeps
 * "Read every 5 minutes." and says why in words; push off or an older gateway
 * changes nothing. The states are the gateway's (gmail-house-push-status.spec.ts).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../services/api/client', () => ({ apiClient: { get: vi.fn(async () => ({ data: {} })), post: vi.fn() } }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'u1', restaurantId: 'rest-A', role: 'owner' }, activeRestaurantId: 'rest-A' }),
}));

import { IntakeHealthSheet } from './IntakeHealthSheet';
import { pushCadence, type MailboxPush, type MailboxReader } from './mail-format';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const reader = (push?: MailboxPush | null): MailboxReader => ({
  granted: true,
  enabled: true,
  lastReadAt: '2026-12-12T11:58:00Z',
  lastError: null,
  bookAddresses: 3,
  ...(push === undefined ? {} : { push }),
});

function draw(r: MailboxReader) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <IntakeHealthSheet
          open
          onClose={() => {}}
          summary={null}
          summaryFailed={false}
          reader={r}
          readerFailed={false}
          sender={null}
          senderFailed={false}
          conversationWords={null}
          intake={{ kind: 'absent' }}
          now={NOW}
          canCheck={false}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('the mailbox door and Gmail push', () => {
  it('pushed and watched: read as letters arrive, and when Gmail last signalled', () => {
    draw(reader({ state: 'on', lastPushAt: '2026-12-12T11:57:00Z', says: null }));
    expect(screen.getByTestId('read-cadence')).toHaveTextContent('Read as letters arrive, and every 5 minutes.');
    expect(screen.getByTestId('push-line')).toHaveTextContent('Gmail last signalled a new letter 3 min ago.');
  });

  it('a failing push keeps the 5-minute cadence and says the failure in words', () => {
    draw(reader({ state: 'failing', lastPushAt: null, says: 'The mailbox could not be watched: Gmail answered 403. The 5-minute read still runs.' }));
    expect(screen.getByTestId('read-cadence')).toHaveTextContent('Read every 5 minutes.');
    expect(screen.getByTestId('push-line')).toHaveTextContent('Gmail answered 403');
  });

  it('push off, or a gateway that does not say: no claim at all', () => {
    draw(reader({ state: 'off', lastPushAt: null, says: null }));
    expect(screen.getByTestId('read-cadence')).toHaveTextContent('Read every 5 minutes.');
    expect(screen.queryByTestId('push-line')).toBeNull();
  });

  it('every state that is not on keeps the 5-minute cadence and has a sentence, even with none sent', () => {
    for (const state of ['not_watched', 'lapsed', 'failing', 'unknown'] as const) {
      const c = pushCadence({ state, lastPushAt: null, says: null }, NOW);
      expect(c.cadence).toBe('Read every 5 minutes.');
      expect(c.line).toMatch(/\w/);
    }
    expect(pushCadence(undefined, NOW)).toEqual({ cadence: 'Read every 5 minutes.', line: null });
    expect(pushCadence({ state: 'on', lastPushAt: null, says: null }, NOW).line).toBe('Gmail has not signalled a new letter yet.');
  });
});

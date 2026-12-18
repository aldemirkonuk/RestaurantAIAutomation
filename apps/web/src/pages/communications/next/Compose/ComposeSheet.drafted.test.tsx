/**
 * "Draft a reply" (r113 mail, DD-r112-19): the composer opens holding the drafted words, says they were
 * written for the reader to check, and names any phrase a vendor could read as a promise to buy. It is
 * a note, never a block: Send is untouched by it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockPost = vi.hoisted(() => vi.fn());

vi.mock('./useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useComposeData')>()),
  useComposeData: () => mockData.current,
  useLetterSenderStanding: () => ({
    restaurantId: 'r1',
    canRelease: false,
    noMailbox: true,
    basis: 'owner',
    checking: false,
    checkedAt: 0,
    recheck: () => {},
  }),
}));

vi.mock('../../../../services/api/client', () => ({
  apiClient: { post: mockPost, get: vi.fn() },
}));

import { ComposeSheet } from './ComposeSheet';

const NO_SENDER = {
  kind: 'none' as const,
  address: null,
  sendable: false,
  ceremony: 'none' as const,
  undoMs: null,
  words:
    'No house sender. This house has not connected a mailbox of its own, and a Mudavym address is a paid-tier option that is not provisioned yet. Connect a mailbox on /connections; nothing is sent until one exists.',
  missing: ['No connected Google account for this house has granted gmail.send.'],
  deployment: {
    address: 'notifications@mudavym.com',
    refusedBecause: 'This mailbox belongs to the deployment, not to this house.',
  },
  subdomain: {
    provisioned: false,
    tier: 'paid' as const,
    words:
      'A Mudavym address on our own sending domain is a paid-tier option and is not provisioned for any house yet.',
  },
  categories: ['price_query'],
  dispatcher: null,
};

const BOOK = [
  {
    providerId: 'p1',
    providerName: 'Fikri Tarım Gıda',
    contactName: 'Fikri',
    email: 'fikri@fikritarim.com',
    source: 'provider' as const,
  },
];

const base = {
  restaurantId: 'r1',
  sender: NO_SENDER,
  senderFailed: false,
  senderError: null,
  book: BOOK,
  bookFailed: false,
  bookError: null,
  byProvider: new Map(),
  templates: [],
  templatesFailed: false,
  templatesError: null,
  insights: [],
  insightsFailed: false,
  insightsError: null,
  queued: [],
  queuedFailed: false,
  refetchQueued: vi.fn(),
};


const ANSWERED = { name: 'Bodega Álvaro', at: '2026-11-06T09:00:00Z', text: 'Can you move Friday?' };
const DRAFTED = {
  providerId: 'p1', answers: 'm6', answerContext: ANSWERED,
  subject: 'Re: Standing order', body: 'Saturday works. We accept the new price.',
};

function open(prefill?: React.ComponentProps<typeof ComposeSheet>['prefill']) {
  return render(
    <MemoryRouter initialEntries={['/communications']}>
      <div className="mudavym">
        <ComposeSheet open onClose={() => {}} prefill={prefill} />
      </div>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockData.current = { ...base };
  mockPost.mockReset();
});

describe('a drafted reply in the composer', () => {
  it('opens holding the drafted subject and words', () => {
    open({ ...DRAFTED, draftNotices: [] });
    expect((screen.getByLabelText('The letter') as HTMLTextAreaElement).value).toBe(DRAFTED.body);
    expect(screen.getByDisplayValue('Re: Standing order')).toBeInTheDocument();
    expect(screen.getByTestId('compose-drafted').textContent).toBe(
      'Written for you; read it before sending. Nothing leaves until you press Send.',
    );
  });

  it('names each phrase that could read as a promise to buy', () => {
    open({ ...DRAFTED, draftNotices: ['We accept', 'place the order'] });
    expect(screen.getByTestId('compose-drafted').textContent).toBe(
      'Written for you; read it before sending. It says \u201cWe accept\u201d, \u201cplace the order\u201d, which a vendor could read as a promise to buy.',
    );
  });

  it('says nothing on a reply a person wrote', () => {
    open({ providerId: 'p1', subject: 'Re: Standing order', answers: 'm6', answerContext: ANSWERED });
    expect(screen.queryByTestId('compose-drafted')).toBeNull();
  });
});

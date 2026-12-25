/**
 * The contextual rail (Inventory / Orders / Providers) under ADR 0191's one
 * shared per-item state (founder, 2026-09-21).
 *
 * Before: the rail built its own key, `insight:<candidate>:<entity>`, filtered
 * client-side on it, and dismissed with a stamped `not_relevant` — so a rail
 * dismissal held on that rail alone, carried a reason nobody chose, and a
 * failed write was swallowed. Pinned here: acts go to the gateway's key, a
 * dismissal asks its reason, a whole-type item offers no one-item Dismiss,
 * and a write that did not land is said.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { restaurantId: 'r1' } }),
}));
vi.mock('@/services/api/client', () => ({
  apiClient: api,
  getErrorMessage: (e: any) => e?.response?.data?.message ?? e?.message ?? 'failed',
}));

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ContextualInsights } from './ContextualInsights';

const ONE = {
  candidate_key: 'wine.stockout_risk.peer_rank',
  category: 'inventory',
  sentence: 'Caymus is the likeliest wine to run out this week.',
  score: 3,
  entity_key: 'Caymus',
  suppression: {
    key: 'insight:wine.stockout_risk.peer_rank#caymus#*',
    keys: { rule: 'insight:wine.stockout_risk.peer_rank' },
  },
};
const WHOLE = {
  candidate_key: 'overall.revenue.goal_pace',
  category: 'inventory',
  sentence: 'The goal is behind pace.',
  score: 2,
  suppression: {
    key: 'insight:overall.revenue.goal_pace',
    keys: { rule: 'insight:overall.revenue.goal_pace' },
  },
};

function serve(rows: unknown[], dispositions: unknown[] = []) {
  api.get.mockImplementation((url: string) =>
    url.includes('/actions?status=all')
      ? Promise.resolve({ data: { items: dispositions } })
      : Promise.resolve({ data: { source: 'stored', insights: rows } }),
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
});

describe('ContextualInsights — one shared per-item state', () => {
  it('shows what the gateway served; it does not re-filter on a key of its own', async () => {
    // A row the rail's OLD filter would have hidden: its colon key.
    serve([ONE], [{ ruleKey: 'insight:wine.stockout_risk.peer_rank:Caymus', status: 'dismissed' }]);
    render(<ContextualInsights host="inventory" />);
    expect(await screen.findByText(ONE.sentence)).toBeInTheDocument();
  });

  it('asks the reason, then dismisses at the gateway key with it', async () => {
    serve([ONE]);
    api.post.mockResolvedValue({ data: {} });
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Why dismiss it' })).getByText('I disagree'),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/analytics/recommendations/r1/action', {
        ruleKey: 'insight:wine.stockout_risk.peer_rank#caymus#*',
        status: 'dismissed',
        reason: 'disagree',
        snapshot: expect.objectContaining({ category: 'inventory' }),
      }),
    );
  });

  it('offers no one-item Dismiss on an item whose key is the whole type', async () => {
    serve([WHOLE]);
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(WHOLE.sentence);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });

  it('says so when a dismissal did not land, and reads the list again', async () => {
    serve([ONE]);
    api.post.mockRejectedValue({ response: { data: { message: 'Only an owner or manager' } } });
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Why dismiss it' })).getByText('Not relevant'),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved (Only an owner or manager)',
    );
    expect(await screen.findByText(ONE.sentence)).toBeInTheDocument();
  });
});

describe('ContextualInsights: an item leaves only once the gateway answered', () => {
  it('stands busy while the dismissal is out, and stays when it is refused', async () => {
    serve([ONE]);
    let refuse = (_: unknown) => {};
    api.post.mockReturnValue(new Promise((_, no) => (refuse = no)));
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    const pick = within(screen.getByRole('group', { name: 'Why dismiss it' })).getByText('Not relevant').closest('button')!;
    fireEvent.click(pick);
    expect(pick).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(ONE.sentence)).toBeInTheDocument();
    refuse(new Error('down'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved (down). The item stays where it was.');
    expect(screen.getByText(ONE.sentence)).toBeInTheDocument();
  });

  it('takes one reason: the others wait, also after the list of reasons is closed and opened', async () => {
    serve([ONE]);
    api.post.mockReturnValue(new Promise(() => {}));
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    fireEvent.click(dismiss);
    const picks = () => within(screen.getByRole('group', { name: 'Why dismiss it' })).getAllByRole('button');
    fireEvent.click(picks()[0]);
    await waitFor(() => expect(picks()[1]).toBeDisabled());
    expect(picks()[0]).toBeEnabled();
    fireEvent.click(dismiss);
    fireEvent.click(dismiss);
    for (const p of picks()) {
      expect(p).toBeDisabled();
      fireEvent.click(p);
    }
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('is gone once it was saved', async () => {
    serve([ONE]);
    api.post.mockResolvedValue({ data: {} });
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Why dismiss it' })).getByText('Not relevant'));
    await waitFor(() => expect(screen.queryByText(ONE.sentence)).not.toBeInTheDocument());
  });
});

describe('ContextualInsights: a chip’s words are the page’s own ink', () => {
  const css = readFileSync(resolve(__dirname, 'contextual-insights.css'), 'utf8');
  it('on the page’s own paper, with no page overriding it', () => {
    const chip = /\n\.ci-chip \{([^}]*)\}/.exec(css)![1];
    expect(chip).toMatch(/background-color: var\(--paper-2,/);
    expect(chip).toMatch(/\n {2}color: var\(--ink-1,/);
    const page = readFileSync(resolve(__dirname, '../../pages/inventory/next/inventory-next.css'), 'utf8');
    expect(page).not.toContain('ci-chip');
  });
});

describe('ContextualInsights — a state it could not read is said', () => {
  it('says so when the gateway could not read what was put away', async () => {
    api.get.mockImplementation((url: string) =>
      url.includes('/actions?status=all')
        ? Promise.resolve({ data: { items: [] } })
        : Promise.resolve({
            data: { source: 'stored', insights: [ONE], suppressionsReadable: false },
          }),
    );
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    expect(screen.getByRole('status')).toHaveTextContent(
      'could not be read just now, so some of these may be ones you already put away',
    );
  });

  it('says nothing of the kind when the state was read', async () => {
    serve([ONE]);
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    expect(screen.queryByText(/could not be read just now/)).not.toBeInTheDocument();
  });
});

/**
 * ADR 0191 round 3 (founder, 2026-09-21): the rail's dismiss list keeps its
 * four choices, but "Already handled" records done and "Not right now" hides
 * the item from this person alone — and Undo reverses the act it was.
 */
describe('ContextualInsights — round 3, what each choice records', () => {
  it("'Already handled' posts done, with no label", async () => {
    serve([ONE]);
    api.post.mockResolvedValue({ data: {} });
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Why dismiss it' })).getByText('Already handled'),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/analytics/recommendations/r1/action',
        expect.objectContaining({ ruleKey: ONE.suppression.key, status: 'done' }),
      ),
    );
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('reason');
    expect(await screen.findByText('Recorded as done')).toBeInTheDocument();
  });

  it("'Not right now' is this person's own snooze, and Undo wakes it", async () => {
    serve([ONE]);
    api.post.mockResolvedValue({ data: {} });
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Why dismiss it' })).getByText('Not right now'),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/analytics/recommendations/r1/action',
        expect.objectContaining({ ruleKey: ONE.suppression.key, status: 'snoozed', snoozeFor: 'me' }),
      ),
    );
    expect(await screen.findByText('Hidden from you until tomorrow')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Undo'));
    await waitFor(() =>
      expect(api.post).toHaveBeenLastCalledWith(
        '/analytics/recommendations/r1/snoozed-for-me/wake',
        { ruleKey: ONE.suppression.key },
      ),
    );
  });

  it("says so when this person's own snoozes could not be read", async () => {
    api.get.mockImplementation((url: string) =>
      url.includes('/actions?status=all')
        ? Promise.resolve({ data: { items: [] } })
        : Promise.resolve({
            data: {
              source: 'stored',
              insights: [ONE],
              suppressionsReadable: true,
              personalSnoozesReadable: false,
            },
          }),
    );
    render(<ContextualInsights host="inventory" />);
    await screen.findByText(ONE.sentence);
    expect(screen.getByRole('status')).toHaveTextContent('could not be read just now');
  });
});

/**
 * ADR 0112 F10, amended 2026-09-25 (the founder, sketch 122 Q2): a hand-off
 * that only opens another page records nothing. Since PR #483 `acted` is the
 * gated, audited "Mark as briefed" stamp, so Act posting it fire-and-forget
 * named the clicker as the briefer, or was refused unseen (audit R4).
 */
describe('ContextualInsights — Act is a hand-off and records nothing', () => {
  it('Act opens the work page and posts nothing', async () => {
    const real = window.location;
    const loc = { href: '' } as Location;
    Object.defineProperty(window, 'location', { configurable: true, value: loc });
    try {
      serve([ONE]);
      render(<ContextualInsights host="inventory" />);
      await screen.findByText(ONE.sentence);
      fireEvent.click(screen.getByRole('button', { name: /^Act/ }));
      expect(loc.href).toContain('insight=');
      expect(loc.href).toContain('from=inventory');
      expect(api.post).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: real });
    }
  });
});

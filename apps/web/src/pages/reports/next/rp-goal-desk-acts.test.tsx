/** Two acts of the goals desk can be out at once: an answer closes, and is said beside, only the one that was sent. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'house-1', activeRole: 'owner' }),
}));
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn() }));
vi.mock('@/services/api/client', () => ({ apiClient: api }));
vi.mock('@/hooks/useGoalScenarios', () => ({ useGoalScenarios: () => ({ book: null, loading: false, failure: null }) }));

import { goals, type GoalsRegister } from './rp-registers-goals';
import { useGoalsDesk } from './useGoalsDesk';

const row = (id: string, name: string) => ({
  goal: { id, name, metric_key: 'bottles_sold', direction: 'at_least', deadline: null, period: 'month', target_value: 400 },
  metricLabel: 'Bottles sold',
  unit: 'units',
  current: 210,
  target: 400,
  progressPct: 0.525,
});
const reg = goals.select({
  status: 'active',
  goals: [row('g1', 'First goal'), row('g2', 'Second goal')],
  total: 2,
  supportedMetrics: [{ key: 'bottles_sold', label: 'Bottles sold', unit: 'units' }],
}) as GoalsRegister;

function Page() {
  const desk = useGoalsDesk({ place: () => {}, queryRoot: 'reports' });
  return <>{goals.view(reg, { days: 30, goals: desk }).node}</>;
}

/** Every write waits here until the test answers it. */
let out: Array<{ land: () => Promise<void>; refuse: (why: string) => Promise<void> }>;
beforeEach(() => {
  out = [];
  const wait = () =>
    new Promise((ok, no) => {
      out.push({
        land: () => act(async () => ok({ data: {} })),
        refuse: (why) => act(async () => no({ response: { data: { message: why } } })),
      });
    });
  for (const verb of [api.post, api.patch, api.put]) verb.mockReset().mockImplementation(wait);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    </QueryClientProvider>,
  );
});

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const nameField = () => screen.getByLabelText('What are we after');
const type = (value: string) => fireEvent.change(nameField(), { target: { value } });
/** Said at the goal it is about. */
const goalOf = (why: RegExp) => screen.getByText(why).closest('li');
const WHY = /the target is above the limit/;

describe('a save that lands closes only the form that was sent', () => {
  it('leaves another goal’s form, and what was typed in it', async () => {
    press('Edit First goal');
    press('Save the change');
    press('Edit Second goal');
    type('Second typed words');
    await out[0].land();
    expect(nameField()).toHaveValue('Second typed words');
    expect(screen.getByRole('button', { name: 'Edit First goal' }).dataset.state).toBe('done');
  });

  it('leaves the same goal’s form when it was cancelled and opened again', async () => {
    press('Edit First goal');
    press('Save the change');
    press('Cancel');
    press('Edit First goal');
    type('Typed after');
    await out[0].land();
    expect(nameField()).toHaveValue('Typed after');
  });

  it('leaves a new goal’s form that was opened again', async () => {
    press('Set a goal');
    type('One');
    fireEvent.change(screen.getByLabelText('Target'), { target: { value: '10' } });
    press('Set the goal');
    press('Cancel');
    press('Set a goal');
    type('Two');
    await out[0].land();
    expect(nameField()).toHaveValue('Two');
  });

  it('closes the form it was sent from', async () => {
    press('Edit First goal');
    press('Save the change');
    await out[0].land();
    expect(screen.queryByLabelText('What are we after')).toBeNull();
  });
});

describe('a refusal is said whatever form is open', () => {
  it('of an archive, while a new goal is being typed', async () => {
    press('Set a goal');
    press('Archive First goal');
    await out[0].refuse('the target is above the limit');
    expect(screen.getAllByText(WHY)).toHaveLength(1);
    expect(goalOf(WHY)).toHaveTextContent('First goal');
    expect(screen.getByText(WHY)).toHaveTextContent('Archiving the goal did not go through');
  });

  it('of an edit, after another goal’s form was opened', async () => {
    press('Edit First goal');
    press('Save the change');
    press('Edit Second goal');
    await out[0].refuse('the target is above the limit');
    expect(screen.getAllByText(WHY)).toHaveLength(1);
    expect(goalOf(WHY)).toHaveTextContent('First goal');
    expect(screen.getByText(WHY)).toHaveTextContent('The edit did not go through');
    expect(screen.getByRole('button', { name: 'Edit First goal' }).dataset.state).toBe('failed');
    // The second goal's own save does not take the first one's words away.
    press('Save the change');
    await out[1].land();
    expect(screen.getAllByText(WHY)).toHaveLength(1);
    press('Dismiss');
    expect(screen.queryByText(WHY)).toBeNull();
  });

  it('in the form itself, once, when that form was the one refused, and on the desk after it is closed', async () => {
    press('Edit First goal');
    press('Save the change');
    await out[0].refuse('the target is above the limit');
    const said = await waitFor(() => screen.getByRole('alert'));
    expect(within(said.closest('form')!).getByText(WHY)).toBeInTheDocument();
    expect(screen.getAllByText(WHY)).toHaveLength(1);
    press('Cancel');
    expect(screen.getAllByText(WHY)).toHaveLength(1);
  });

  it('of an archive, beside an open form that was refused as well', async () => {
    press('Edit First goal');
    press('Save the change');
    await out[0].refuse('the target is above the limit');
    press('Archive Second goal');
    await out[1].refuse('the house is closed');
    expect(screen.getByText(WHY).closest('form')).not.toBeNull();
    expect(goalOf(/the house is closed/)).toHaveTextContent('Second goal');
  });

  it('of a new goal, by "Set a goal" once its form is closed', async () => {
    press('Set a goal');
    type('One');
    fireEvent.change(screen.getByLabelText('Target'), { target: { value: '10' } });
    press('Set the goal');
    press('Cancel');
    await out[0].refuse('the target is above the limit');
    expect(goalOf(WHY)).toBeNull();
    expect(screen.getAllByText(WHY)).toHaveLength(1);
  });
});

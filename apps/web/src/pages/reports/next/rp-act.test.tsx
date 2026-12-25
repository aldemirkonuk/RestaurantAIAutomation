/** An act of this page answers on its own button: busy, done once the server answered, or refused. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Act, mustHold, readAgain } from './rp-act';
import { LeadHold } from './Overview';
import { GoalForm } from './rp-registers-goals';

const button = () => screen.getByRole('button');

describe('a request of the reports page answers where it was pressed', () => {
  it('is busy until the answer, and only then says it is done', async () => {
    let land: (v: boolean) => void = () => {};
    render(
      <Act run={() => mustHold(new Promise<boolean>((r) => (land = r)))} done="Asked">
        Write it up
      </Act>,
    );
    fireEvent.click(button());
    await waitFor(() => expect(button()).toHaveAttribute('aria-busy', 'true'));
    expect(button().dataset.state).toBe('busy');
    land(true);
    await waitFor(() => expect(button().dataset.state).toBe('done'));
  });

  it('a desk that answered false, and a read that failed again, are refusals and never done', async () => {
    const { unmount } = render(
      <Act run={() => mustHold(Promise.resolve(false))} done="Asked">
        Try again
      </Act>,
    );
    fireEvent.click(button());
    await waitFor(() => expect(button().dataset.state).toBe('failed'));
    unmount();
    render(
      <Act run={() => readAgain(() => Promise.resolve({ isError: true }))} done="Read">
        Read it again
      </Act>,
    );
    fireEvent.click(button());
    await waitFor(() => expect(button().dataset.state).toBe('failed'));
  });
});

describe('a goal that was not set keeps its form', () => {
  it('stays open with what was typed and the reason beside the button', async () => {
    const onSubmit = vi.fn(async () => false);
    render(
      <GoalForm
        metrics={[{ key: 'purchase_spend', label: 'Purchasing spend', unit: 'currency' }] as never}
        scenarios={{ loading: false, failure: null, book: null } as never}
        scenarioRequest={{ send: () => {}, busy: false, note: null, error: null, reset: () => {} }}
        initial={{ id: 'g1', name: 'Spend less', metricKey: 'purchase_spend', unit: 'currency', target: 900 } as never}
        submitLabel="Save the change"
        busy={false}
        refusal="The edit did not go through: the target is above the limit"
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save the change' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('the target is above the limit');
    expect(screen.getByDisplayValue('Spend less')).toBeInTheDocument();
  });
});

describe('the lead holds the room its answer takes', () => {
  it('waits in the answer, the drawing and the figures of the lead itself', () => {
    const { container } = render(<LeadHold />);
    for (const part of ['.rp-ov-hold__answer', '.rp-ov-draw .mdv-sk__chart', '.rp-ov-figs'])
      expect(container.querySelector(part), part).not.toBeNull();
  });
});

describe('a line draws once, and only what was measured', () => {
  const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8');
  it('the measured line is drawn by clip-path, a part day and a projection only fade in after it', () => {
    expect(css).toMatch(/\[data-draw='drawn'\] \.rp-line \{\s*animation: rp-line-draw var\(--dur-settle\)/);
    for (const c of ['rp-part', 'rp-proj'])
      expect(css).toMatch(new RegExp(`\\[data-draw='drawn'\\] \\.${c} \\{\\s*animation: rp-value-in`));
    expect(css).not.toMatch(/data-draw='(settled|still)'\] \.rp-line/);
  });
});

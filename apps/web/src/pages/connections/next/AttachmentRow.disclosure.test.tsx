import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { render as rtlRender } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AttachmentRow, WHY_COLLAPSE_AT } from './AttachmentRow';

/** A row reads the address bar to open itself, so it needs a router. */
const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
const whyButton = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('.mdv-why > button');

const base = {
  title: 'Mail',
  owner: "the house's",
  last: null,
  stopNote: 'A manager stops it.',
};

describe('AttachmentRow why-line (r58 N-04)', () => {
  it('keeps a short sentence in view', () => {
    const { container } = render(<AttachmentRow {...base} why="Letters go out from here." />);
    expect(whyButton(container)).toBeNull();
    expect(container.querySelector('div.cx-row-why')?.textContent).toBe('Letters go out from here.');
  });

  it('folds a long sentence behind "Why it is here", closed to start', () => {
    const long = 'x'.repeat(WHY_COLLAPSE_AT + 1);
    const { container } = render(<AttachmentRow {...base} why={long} />);
    const b = whyButton(container);
    expect(b?.textContent).toBe('Why it is here');
    expect(b?.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).toContain(long);
  });

  it('never folds a why that carries a control', () => {
    const { container } = render(
      <AttachmentRow {...base} why={<>{'y'.repeat(300)} <button type="button">Fix</button></>} />,
    );
    expect(whyButton(container)).toBeNull();
  });

  it('folds a long why written as a fragment with emphasis, which is how every real row writes it', () => {
    const { container } = render(
      <AttachmentRow {...base} why={<>{'y'.repeat(100)} <em>{'z'.repeat(100)}</em> end.</>} />,
    );
    const b = whyButton(container);
    expect(b?.textContent).toBe('Why it is here');
    expect(b?.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps a short fragment in view', () => {
    const { container } = render(<AttachmentRow {...base} why={<>Short <em>one</em>.</>} />);
    expect(whyButton(container)).toBeNull();
  });
});

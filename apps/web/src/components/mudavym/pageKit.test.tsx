import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HouseShellContext } from './houseShellContext';
import { PageHead } from './PageHead';
import { Why } from './Why';
import { Wordmark } from './Wordmark';
import { useArrive, useReflow } from '../../lib/mudavym/pageMotion';

const reduced = (on: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: on && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null }) as unknown as MediaQueryList,
  );

describe('the page kit (ADR 0443)', () => {
  it('names the room once, as the h1', () => {
    render(<PageHead title="Orders" status="3 are late" action={<button>New order</button>} />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText('3 are late')).toBeTruthy();
  });

  it('keeps an explanation closed and out of reach until asked for', () => {
    render(<Why label="How this is worked out"><a href="/x">the working</a></Why>);
    const button = screen.getByRole('button', { name: 'How this is worked out' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'the working' })).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole('link', { name: 'the working' })).toBeTruthy();
  });

  it('draws the in-page wordmark only outside the shell', () => {
    const { container, rerender } = render(<Wordmark />);
    expect(container.textContent).toBe('Mudavym.');
    rerender(<HouseShellContext.Provider value={true}><Wordmark /></HouseShellContext.Provider>);
    expect(container.textContent).toBe('');
  });
});

describe('page motion', () => {
  const run = vi.fn();
  const own = Element.prototype.animate;
  beforeEach(() => { run.mockReset(); Element.prototype.animate = run as unknown as typeof own; });
  afterEach(() => { Element.prototype.animate = own; vi.restoreAllMocks(); });

  function Arriving({ ready }: { ready: boolean }) {
    const ref = useArrive<HTMLDivElement>(ready);
    return <div ref={ref}><p>a</p><p>b</p></div>;
  }
  function List({ rows }: { rows: string[] }) {
    const ref = useReflow<HTMLUListElement>(rows.join());
    return <ul ref={ref}>{rows.map((r) => <li key={r} data-key={r}>{r}</li>)}</ul>;
  }

  it('arrives once, when the data lands, and not again on a refetch', () => {
    reduced(false);
    const { rerender } = render(<Arriving ready={false} />);
    expect(run).not.toHaveBeenCalled();
    rerender(<Arriving ready />);
    rerender(<Arriving ready={false} />);
    rerender(<Arriving ready />);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('moves nothing under reduced motion', () => {
    reduced(true);
    render(<Arriving ready />);
    const { rerender } = render(<List rows={['a', 'b']} />);
    rerender(<List rows={['b', 'a', 'c']} />);
    expect(run).not.toHaveBeenCalled();
  });

  it('fades in a row that is new, and only that row', () => {
    reduced(false);
    const { rerender } = render(<List rows={['a']} />);
    expect(run).not.toHaveBeenCalled();
    rerender(<List rows={['a', 'b']} />);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

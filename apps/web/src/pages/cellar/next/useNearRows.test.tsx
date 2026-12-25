import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nearParts, useNearRows } from './useNearRows';

const rows = (parts: ReturnType<typeof nearParts>) => parts.flatMap((p) => ('row' in p ? [p.row] : []));
const room = (parts: ReturnType<typeof nearParts>) => parts.reduce((n, p) => n + ('gap' in p ? p.gap : 50), 0);

describe('nearParts', () => {
  const heights = Array.from({ length: 500 }, () => 50);

  it('draws the rows on the screen and six past each edge; the rest is room of the same height', () => {
    const parts = nearParts(heights, 5000, 5500, null);
    expect(rows(parts)[0]).toBe(94);
    expect(rows(parts).at(-1)).toBe(115);
    expect(room(parts)).toBe(500 * 50);
  });

  it('keeps a row a reader is on, wherever the screen is, and still adds up', () => {
    const parts = nearParts(heights, 0, 500, 300);
    expect(rows(parts)).toContain(300);
    expect(rows(parts)).toHaveLength(17);
    expect(room(parts)).toBe(500 * 50);
  });

  it('gives every gap a key of its own', () => {
    const ats = nearParts(heights, 5000, 5500, 2).flatMap((p) => ('gap' in p ? [p.at] : []));
    expect(new Set(ats).size).toBe(ats.length);
  });

  it('draws the end nearest the screen for a list scrolled past, never nothing', () => {
    expect(rows(nearParts(heights, 99_000, 99_500, null))).toContain(499);
    expect(rows(nearParts(heights, -9000, -8500, null))).toContain(0);
  });
});

const KEYS = Array.from({ length: 300 }, (_, i) => `k${i}`);
function List({ keep = null }: { keep?: number | null }) {
  const { listRef, parts, listProps } = useNearRows<HTMLDivElement>(KEYS, 50, keep);
  return (
    <div ref={listRef} {...listProps}>
      {parts.map((p) =>
        'gap' in p ? <div key={p.at} aria-hidden="true" style={{ height: p.gap }} /> : (
          <button key={KEYS[p.row]} type="button" data-row={p.row}>Row {p.row}</button>
        ))}
    </div>
  );
}

describe('useNearRows', () => {
  const was = Element.prototype.scrollIntoView;
  beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
  afterEach(() => { Element.prototype.scrollIntoView = was; });

  it('draws a screenful of a long list', () => {
    render(<List />);
    expect(screen.getAllByRole('button').length).toBeLessThan(40);
  });

  it('walks past the drawn rows with the keyboard: End, Up, Home, Down', () => {
    render(<List />);
    const first = screen.getByRole('button', { name: 'Row 0' });
    first.focus();
    fireEvent.keyDown(first, { key: 'End' });
    expect(document.activeElement).toHaveTextContent('Row 299');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toHaveTextContent('Row 298');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toHaveTextContent('Row 0');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toHaveTextContent('Row 1');
  });

  it('keeps the row a record was opened from', () => {
    render(<List keep={250} />);
    expect(screen.getByRole('button', { name: 'Row 250' })).toBeInTheDocument();
  });

  it('draws every row for print, then lets go', () => {
    render(<List />);
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(screen.getAllByRole('button')).toHaveLength(300);
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(screen.getAllByRole('button').length).toBeLessThan(40);
  });
});

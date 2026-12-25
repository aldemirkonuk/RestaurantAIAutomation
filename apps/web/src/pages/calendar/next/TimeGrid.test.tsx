import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TimeGrid from './TimeGrid';
import type { CalEvent, CalendarData } from './useCalendarNextData';

const DAY = '2026-09-17';
const entry = (over: Partial<CalEvent>) =>
  ({ id: 'e1', seriesId: 'e1', title: 'Milk', date: DAY, startTime: '09:00', endTime: '10:00', type: 'delivery', ...over }) as CalEvent;

function draw(events: CalEvent[]) {
  const onMove = vi.fn();
  const onOpenEvent = vi.fn();
  const data = { events, byDay: new Map([[DAY, events]]), isRuledOff: () => false } as unknown as CalendarData;
  render(
    <TimeGrid
      data={data}
      cursor={new Date(2026, 8, 17)}
      days={1}
      onOpenEvent={onOpenEvent}
      onCreateAt={() => undefined}
      onMove={onMove}
    />,
  );
  return { onMove, onOpenEvent };
}
const phone = () =>
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('767'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
const block = (name: RegExp) => screen.getByRole('button', { name }).closest('.cn-block') as HTMLElement;

describe('TimeGrid', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives an hour on the phone two 44px targets, and a short entry one', () => {
    phone();
    draw([entry({}), entry({ id: 'e2', title: 'Ice', startTime: '12:00', endTime: '12:15' })]);
    expect(block(/^(?!Resize).*Milk/)).toHaveStyle({ height: '88px' });
    expect(screen.getByRole('button', { name: 'Resize Milk' })).toHaveStyle({ height: '44px' });
    expect(block(/^(?!Resize).*Ice/)).toHaveStyle({ height: '44px' });
    expect(screen.queryByRole('button', { name: 'Resize Ice' })).toBeNull();
  });

  it('opens a pressed block, and does not open one that was carried somewhere else', () => {
    const { onMove, onOpenEvent } = draw([entry({})]);
    const open = screen.getByRole('button', { name: /^(?!Resize).*Milk/ });
    fireEvent.click(open);
    expect(onOpenEvent).toHaveBeenCalledTimes(1);
    // jsdom drops the coordinates of a PointerEvent, so a mouse event stands in.
    const at = (type: string, y: number) => new MouseEvent(type, { bubbles: true, clientX: 0, clientY: y });
    fireEvent(open, at('pointerdown', 0));
    fireEvent(window, at('pointermove', 44));
    fireEvent(window, at('pointerup', 44));
    fireEvent.click(open);
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }), {
      eventDate: DAY,
      eventTime: '10:00',
      eventTimeEnd: '11:00',
    });
    expect(onOpenEvent).toHaveBeenCalledTimes(1);
  });
});

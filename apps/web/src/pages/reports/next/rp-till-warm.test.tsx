/**
 * r111-5 (#2229): a till-window chip asks for its read before the click, on pointer, focus or touch.
 * The data layer decides whether anything is read (useReportsNextData.test.tsx); the chip only asks.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TillWindowPicker } from './Cutting';

describe('the till window chips warm their read', () => {
  it('[REVERT-FAILS] pointer, focus and touch on a chip each ask for that window, and a click asks for nothing', () => {
    const warm = vi.fn();
    const change = vi.fn();
    render(<TillWindowPicker days={30} onChange={change} onWarm={warm} />);
    const chip = screen.getByRole('button', { name: '90 days' });
    fireEvent.pointerEnter(chip);
    fireEvent.focus(chip);
    fireEvent.touchStart(chip);
    expect(warm).toHaveBeenCalledTimes(3);
    expect(warm).toHaveBeenCalledWith(90);
    fireEvent.click(chip);
    expect(change).toHaveBeenCalledWith(90);
    expect(warm).toHaveBeenCalledTimes(3);
  });

  it('a picker with no warm-up (the export shelf, a test) draws and clicks as before', () => {
    const change = vi.fn();
    render(<TillWindowPicker days={30} onChange={change} />);
    fireEvent.pointerEnter(screen.getByRole('button', { name: '7 days' }));
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(change).toHaveBeenCalledWith(7);
  });
});

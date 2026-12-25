/**
 * The clean leave: a Close, Esc or scrim click closes at once, with motion on
 * and with it off. `onClose` fires on the gesture, the dialog is gone, the page
 * takes the next tap. What still moves is a picture of the sheet, put back
 * inert for 160 ms (`leavePicture`); under reduced motion there is none. The
 * tear of a dirty Sheet keeps its own way out. jsdom has no Web Animations, so
 * the tests stub `animate` and read what the primitive scheduled.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Sheet } from './Sheet';
import { resetLabelWarnings, resetSheetWidth } from './overlayState';
import { resetMudavymShell } from '../../lib/mudavym/shellGround';

function setReduced(reduce: boolean) {
  (window.matchMedia as unknown as ReturnType<typeof vi.fn>).mockImplementation((query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

const animateSpy = vi.fn((..._args: unknown[]) => ({ cancel: vi.fn() }));
const onClose = vi.fn();

const onTear = vi.fn();

function Harness({ dirty = false }: { dirty?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mudavym">
      <Sheet
        open={open}
        dirty={dirty}
        onTear={onTear}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        label="Detail"
        title="Kavaklıdere"
      >
        <p>body</p>
      </Sheet>
    </div>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  setReduced(false);
  resetMudavymShell();
  resetLabelWarnings();
  resetSheetWidth();
  animateSpy.mockClear();
  onClose.mockClear();
  onTear.mockClear();
  (HTMLElement.prototype as unknown as { animate: unknown }).animate = animateSpy;
});
afterEach(() => {
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  act(() => void vi.runOnlyPendingTimers());
  vi.useRealTimers();
});

const picture = () => document.querySelector('.mdv-ovl[data-leaving="true"]') as HTMLElement | null;

describe('the clean leave', () => {
  for (const reduce of [false, true]) {
    const mode = reduce ? 'with motion off' : 'with motion on';

    for (const [way, leave] of [
      ['Close', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
      ['the scrim click', () => fireEvent.click(document.querySelector('.mdv-ovl__scrim') as HTMLElement)],
      ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
    ] as const) {
      it(`${way} closes at once ${mode}`, () => {
        setReduced(reduce);
        render(<Harness />);
        animateSpy.mockClear(); // the open animation is not the leave
        leave();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
        if (reduce) {
          expect(animateSpy).not.toHaveBeenCalled();
          expect(picture()).toBeNull();
        } else {
          expect(animateSpy).toHaveBeenCalledTimes(1);
          expect((animateSpy.mock.calls[0] as unknown as [unknown, KeyframeAnimationOptions])[1].duration).toBe(160);
        }
      });
    }
  }

  it('the picture takes no tap, no focus and no reader, has no scrim, and is gone after 160 ms', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const p = picture()!;
    expect(p.getAttribute('aria-hidden')).toBe('true');
    expect(p.hasAttribute('inert')).toBe(true);
    expect(p.style.pointerEvents).toBe('none');
    expect(p.querySelector('.mdv-ovl__scrim')).toBeNull();
    act(() => void vi.advanceTimersByTime(161));
    expect(picture()).toBeNull();
  });

  it('under reduced motion it closes at once and animates nothing (ADR 0112)', () => {
    setReduced(true);
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(animateSpy).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(500));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes at once where the browser has no Web Animations', () => {
    delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('the tear', () => {
  it('a dirty Sheet still tears on Escape: it animates out on tuck, then closes', () => {
    render(<Harness dirty />);
    animateSpy.mockClear();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onTear).toHaveBeenCalledWith('esc');
    expect(onClose).not.toHaveBeenCalled();
    expect(animateSpy).toHaveBeenCalledTimes(1);
    const [frames, opts] = animateSpy.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[1]).toMatchObject({ opacity: 0 });
    expect(String(frames[1].transform)).toMatch(/translate[XY]\(28px\)/);
    expect(opts.duration).toBe(300);
    act(() => void vi.advanceTimersByTime(301));
    expect(onClose).toHaveBeenCalledTimes(1);
    // It has made its own way out: no second picture leaves.
    expect(picture()).toBeNull();
    expect(animateSpy).toHaveBeenCalledTimes(1);
  });
});

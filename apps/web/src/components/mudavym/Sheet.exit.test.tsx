/**
 * The clean leave obeys MOTIONS.md (ADR 0112): "No exit animation" and "No
 * scrim fade". A Close, Esc or scrim click closes at once, with motion on and
 * with it off; the tear of a dirty Sheet is the one exit motion and still
 * runs. Design critic N-12 (875a267b3) had added a 140 ms leave and a scrim
 * fade; r114 reports-g5 took them out. jsdom has no Web Animations, so the
 * tests stub `animate` on the elements and read what the primitive scheduled.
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
  vi.useRealTimers();
});

describe('the clean leave', () => {
  for (const reduce of [false, true]) {
    const mode = reduce ? 'with motion off' : 'with motion on';

    it(`Close closes at once ${mode}, and nothing animates on the way out`, () => {
      setReduced(reduce);
      render(<Harness />);
      animateSpy.mockClear(); // the open animation is not the leave
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(animateSpy).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it(`the scrim click and Escape close at once too ${mode}, with no scrim fade`, () => {
      setReduced(reduce);
      const { unmount } = render(<Harness />);
      animateSpy.mockClear();
      fireEvent.click(document.querySelector('.mdv-ovl__scrim') as HTMLElement);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(animateSpy).not.toHaveBeenCalled();
      unmount();
      onClose.mockClear();
      render(<Harness />);
      animateSpy.mockClear();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(animateSpy).not.toHaveBeenCalled();
    });
  }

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

describe('the tear, the one exit motion', () => {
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
  });
});

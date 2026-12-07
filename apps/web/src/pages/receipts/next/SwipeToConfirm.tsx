/**
 * SwipeToConfirm — the receipts ceremony the founder named ("a swipe-up
 * confirm motion is likely living here"). A deliberate gesture with real
 * travel: drag the handle UP through the track; releasing early settles
 * back (tuck), completing the travel fires onConfirm once.
 *
 * Keyboard and reduced-motion path: focus the handle and HOLD Space or
 * Enter — progress fills over the pour duration (620ms, un-eased, the same
 * honesty rule as every countdown: linear, no theatrical easing). Letting
 * go early resets. Screen readers get the control as a button whose label
 * says exactly what completing it asserts.
 *
 * THE SEAL (founder, 2026-09-06, batch 64: "Decide as a module: seal all
 * three"). `onChallenge` is the SAME contract `HoldToApprove` carries, lifted
 * rather than re-invented: the proof is minted when the gesture BEGINS, and a
 * mint that fails or resolves null does NOT confirm — the control says the seal
 * could not be issued and nothing is sent. A silent fallback to an unsealed call
 * would be the one failure this whole mechanism exists to prevent, arriving
 * through the UI instead of the API.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { animate, pour, stamp, tuck, useReducedMotion } from '../../../lib/mudavym/motion';
import { Seal } from '../../../components/mudavym/Seal';
import { MONO, SANS } from './rc2-format';

const TRAVEL = 96; // px of upward drag that constitutes the gesture
const WAIT_SIGN_AFTER_MS = 400; // the house loader's ladder: nothing shows sooner

interface Props {
  label: string;
  /** What completing the gesture asserts — read to screen readers too. */
  assertion: string;
  disabled?: boolean;
  /**
   * Called once when the gesture completes. Receives the challenge token when
   * `onChallenge` supplied one; callers that do not seal keep the `() => void`
   * shape and get `null`.
   */
  onConfirm: (challenge?: string | null, how?: { viaKeyboard: boolean }) => void;
  /** Mint the proof, at the moment the gesture BEGINS. See the header. */
  onChallenge?: () => Promise<string | null>;
  /**
   * True when a gesture begins; false when it is abandoned (released early) or
   * its seal could not be issued. A completed gesture stays true: the caller's
   * own write decides what follows. Lets the page hold still what sits above
   * the handle while it is being held (B5 ci1).
   */
  onGesture?: (active: boolean) => void;
}

export function SwipeToConfirm({
  label,
  assertion,
  disabled = false,
  onConfirm,
  onChallenge,
  onGesture,
}: Props) {
  const reduced = useReducedMotion();
  // Read through a ref: the caller's callback changes identity on every render it
  // causes, and a dependency on it would re-run the hold's cleanup (stopHold) and
  // cancel the very gesture that reported itself.
  const onGestureRef = useRef(onGesture);
  onGestureRef.current = onGesture;
  const [progress, setProgress] = useState(0); // 0..1
  const [settling, setSettling] = useState(false);
  const [sealNote, setSealNote] = useState<string | null>(null);
  const doneRef = useRef(false);
  const startY = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);
  const holdStart = useRef(0);
  /**
   * How THIS gesture was driven, set by the gesture itself. The caller used to
   * ask `document.activeElement` inside `onConfirm`, but by then completing has
   * disabled the handle and a real browser has already dropped focus to BODY.
   */
  const viaKeyboard = useRef(false);
  /** The in-flight mint, started when the gesture began. */
  const challengeRef = useRef<Promise<string | null> | null>(null);
  /** The pressed seal that lands in the handle when the gesture completes. */
  const sealRef = useRef<HTMLSpanElement | null>(null);
  /** The loading sign under "Confirming…", once confirming outlasts a glance. */
  const waitRef = useRef<HTMLSpanElement | null>(null);
  const [waiting, setWaiting] = useState(false);

  /** Begin minting the proof, once per gesture. */
  const beginChallenge = useCallback(() => {
    if (!onChallenge || challengeRef.current) return;
    challengeRef.current = Promise.resolve()
      .then(() => onChallenge())
      .catch(() => null);
  }, [onChallenge]);

  /*
   * `how` is read here, at the moment of completion, never from
   * document.activeElement later: completing disables the handle, and Chromium
   * blurs a disabled focused button before the (async) challenge resolves.
   */
  const complete = useCallback((how: 'keyboard' | 'pointer' = 'pointer') => {
    if (doneRef.current) return;
    doneRef.current = true;
    setProgress(1);
    const info = { viaKeyboard: how === 'keyboard' };

    // No proof was asked for: the original behaviour, unchanged.
    if (!challengeRef.current) {
      onConfirm(null, info);
      return;
    }

    const pending = challengeRef.current;
    challengeRef.current = null;
    void pending
      .then((token) => {
        if (!token) throw new Error('no seal');
        onConfirm(token, info);
      })
      .catch(() => {
        // Not sealed, and said so. The gesture completed and the confirmation
        // did not — a different sentence from "released early", because the
        // operator did nothing wrong.
        doneRef.current = false;
        setProgress(0);
        setSealNote('The seal could not be issued — nothing was confirmed.');
        onGestureRef.current?.(false);
      });
  }, [onConfirm]);

  const reset = useCallback(() => {
    startY.current = null;
    if (!doneRef.current) {
      // The gesture ended without a confirmation, so the seal it began is
      // abandoned. It expires on the server; nothing here spends it.
      challengeRef.current = null;
      setSettling(true);
      setProgress(0);
      onGestureRef.current?.(false);
    }
  }, []);

  // pointer path
  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled || doneRef.current) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    viaKeyboard.current = false;
    setSettling(false);
    setSealNote(null);
    beginChallenge();
    onGestureRef.current?.(true);
    startY.current = e.clientY;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (startY.current === null || doneRef.current) return;
    const p = Math.min(Math.max((startY.current - e.clientY) / TRAVEL, 0), 1);
    setProgress(p);
    if (p >= 1) complete();
  };
  const onPointerUp = () => {
    if (doneRef.current) return;
    reset();
  };

  // keyboard hold path — linear fill, per the un-eased countdown rule
  const stopHold = useCallback(() => {
    if (holdTimer.current !== null) {
      window.cancelAnimationFrame(holdTimer.current);
      holdTimer.current = null;
    }
    if (!doneRef.current) reset();
  }, [reset]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled || doneRef.current) return;
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (holdTimer.current !== null) return; // already holding
    viaKeyboard.current = true;
    setSettling(false);
    setSealNote(null);
    beginChallenge();
    onGestureRef.current?.(true);
    holdStart.current = performance.now();
    const tick = () => {
      const p = Math.min((performance.now() - holdStart.current) / pour.ms, 1);
      setProgress(p);
      if (p >= 1) {
        holdTimer.current = null;
        complete('keyboard');
        return;
      }
      holdTimer.current = window.requestAnimationFrame(tick);
    };
    holdTimer.current = window.requestAnimationFrame(tick);
  };
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') stopHold();
  };
  useEffect(() => () => stopHold(), [stopHold]);

  const done = doneRef.current;

  /*
   * THE MOTION SIGNATURE (walk-through W21, 2026-10-01: "add a motion
   * signature to … swipe up to confirm"). Completing the travel lands the
   * house's pressed Seal in the handle on `stamp`, the one motion allowed to
   * overshoot, exactly as HoldToApprove lands its seal: one signature for every
   * consent gesture in the house. It marks the GESTURE completing, never the
   * verification succeeding (the label stays "Confirming…"), and it does not
   * delay `onConfirm`. Under reduced motion nothing is scheduled; the seal is
   * simply there.
   */
  useEffect(() => {
    if (done && sealRef.current && !reduced) {
      animate(
        sealRef.current,
        [
          { transform: 'scale(0.8)', opacity: 0.3 },
          { transform: 'scale(1)', opacity: 1 },
        ],
        stamp,
      );
    }
  }, [done, reduced]);

  /*
   * THE LOADING SIGN (W21 rework, founder: "seal lands + a loading sign").
   * The house loader's ladder: nothing under 400ms, so a quick confirmation
   * never flickers a sign; after that a thin seal line breathes under
   * "Confirming…" at the house skeleton's pulse (1.6s, opacity only). Nothing
   * spins or counts. Under reduced motion the line is simply there.
   */
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setWaiting(true), WAIT_SIGN_AFTER_MS);
    return () => {
      window.clearTimeout(t);
      setWaiting(false);
    };
  }, [done]);
  useEffect(() => {
    const el = waitRef.current;
    if (!waiting || !el || reduced || typeof el.animate !== 'function') return;
    const pulse = el.animate([{ opacity: 0.3 }, { opacity: 0.9 }, { opacity: 0.3 }], {
      duration: 1600,
      easing: 'ease-in-out',
      iterations: Infinity,
    });
    return () => pulse.cancel();
  }, [waiting, reduced]);

  return (
    <div style={{ fontFamily: SANS }}>
      <div
        style={{
          position: 'relative',
          height: TRAVEL + 44,
          width: 76,
          margin: '0 auto',
          borderRadius: 38,
          background: 'var(--paper-1, #F3EFE6)',
          border: '1px solid var(--paper-2, #EAE4D8)',
          overflow: 'hidden',
          opacity: disabled && !done ? 0.5 : 1,
        }}
      >
        {/* Fill rises with the gesture. A full-height layer scaled from its
            bottom edge: transform only, never height, so a drag frame is a
            compositor write and not a layout (r102 motion-1). */}
        <div
          aria-hidden="true"
          data-testid="swipe-fill"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: '100%',
            transformOrigin: 'bottom',
            transform: `scaleY(${progress})`,
            background: done ? 'var(--seal, #1A5E6B)' : 'var(--seal-tint, rgba(26,94,107,.10))',
            transition: settling && !reduced ? `transform ${tuck.ms}ms ${tuck.easing}` : 'none',
          }}
        />
        <button
          type="button"
          role="button"
          aria-label={`${label}. ${assertion} Hold Space or drag up to complete.`}
          disabled={disabled || done}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          // A consent hold must not complete undeliberately: losing focus
          // mid-hold (click away, Alt-Tab) cancels like a lifted key
          // (opus-honesty BLOCKER 2 / receipts-audit D3).
          onBlur={stopHold}
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 0,
            // Rides the finger 1:1 on translateY. On completion it sits at
            // TRAVEL with no transition: the money moment does not ease.
            transform: `translateX(-50%) translateY(${-(done ? TRAVEL : progress * TRAVEL)}px)`,
            width: 60,
            height: 40,
            borderRadius: 20,
            border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
            background: 'var(--paper-0, #FAF7F1)',
            color: 'var(--seal-deep, #14515C)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: disabled || done ? 'default' : 'grab',
            touchAction: 'none',
            transition: settling && !reduced && !done ? `transform ${tuck.ms}ms ${tuck.easing}` : 'none',
            fontFamily: MONO,
            fontSize: 15,
          }}
        >
          {/* Icons, not glyphs (no emoji anywhere on a rebuilt page). The
              button's own aria-label already says what the gesture asserts,
              so the mark itself is decorative. */}
          {done ? (
            <span ref={sealRef} data-testid="swipe-seal" style={{ display: 'flex' }}>
              <Seal size={26} pressed aria-hidden="true" />
            </span>
          ) : (
            <ArrowUp size={16} strokeWidth={2} aria-hidden="true" />
          )}
        </button>
      </div>
      <p
        style={{
          textAlign: 'center',
          fontFamily: MONO,
          fontSize: 9.5,
          letterSpacing: '0.1em',
          textTransform: 'uppercase',
          color: done ? 'var(--seal-deep, #14515C)' : 'var(--ink-4, #665D50)',
          margin: '6px 0 0',
        }}
      >
        {/* The gesture completing is NOT the verification succeeding — the
            control never claims "Verified"; on success the document leaves
            the queue, and on failure the parent remounts this control fresh
            (receipts-audit.md, BLOCKER 2). */}
        {done ? 'Confirming…' : label}
      </p>
      {/* The slot is always there, so the sign appearing moves nothing. */}
      <span
        ref={waitRef}
        data-testid={waiting ? 'swipe-waiting' : undefined}
        aria-hidden="true"
        style={{
          display: 'block',
          width: 28,
          height: 2,
          borderRadius: 1,
          margin: '4px auto 0',
          background: 'var(--seal, #1A5E6B)',
          opacity: waiting ? (reduced ? 0.7 : 0.3) : 0,
        }}
      />
      <p style={{ textAlign: 'center', fontSize: 10.5, color: 'var(--ink-4, #665D50)', margin: '2px 0 0', maxWidth: 220, marginLeft: 'auto', marginRight: 'auto' }}>
        {assertion}
      </p>
      {/* A failed mint is a failure IN WORDS, never a silent unsealed call. */}
      {sealNote && (
        <p
          role="alert"
          style={{
            textAlign: 'center',
            fontSize: 11,
            color: 'var(--ink-1, #211C16)',
            margin: '4px 0 0',
            maxWidth: 240,
            marginLeft: 'auto',
            marginRight: 'auto',
          }}
        >
          {sealNote}
        </p>
      )}
    </div>
  );
}
